import { imageListError } from "@/lib/input-validation";
import { NextRequest, NextResponse } from "next/server";
import { openAIPost } from "@/lib/openai-request";
import { parseCardReads } from "@/lib/sku-run";
import { DIVIDER_SCHEMA, parseDividerReply, parseSameReply } from "@/lib/divider-reply";
import { FINGERPRINT_PROMPT } from "@/lib/photo-fingerprint";
import { visionModel } from "@/lib/ai-models";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { checkAndConsumeAiUsage, AI_USAGE_LIMIT_MESSAGE } from "@/lib/ai-usage";

export const runtime = "nodejs";

const MAX_ATTEMPTS = 3;
const RATE_LIMIT_DELAY_MS = 15000;
const RETRY_DELAY_MS = 2000;

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Settings -> "Batch upload: item dividers" -> On. An alternative to
// /api/group-photos' similarity-based grouping for sellers who shoot a
// numbered marker (a card, a tag, the outside of a poly bag -- whatever
// they use) as the last photo of each item. Unlike grouping, this is a
// per-photo, order-independent classification -- "is this photo mainly a
// visible number, not the item" -- so unlike group-photos there is no
// "last group carries over as pending into the next chunk" dependency
// between chunks, and the client is free to fire multiple chunks
// concurrently instead of strictly one after another. See
// src/app/batch-upload/page.tsx's handleGroupPhotos for how the result
// is turned into groups (every marker photo closes the current item and
// is itself excluded from that item's photos) and how the extracted
// number pre-fills that item's SKU field.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const gated = await planGate(auth.user.id, "ai");
  if (gated) return gated;

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured on the server." },
      { status: 500 }
    );
  }

  let body: { images?: { data: string; mediaType: string }[]; read?: boolean; fingerprint?: boolean; compare?: { a?: number } };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const images = body.images ?? [];
  const badImages = imageListError(images, 60);
  if (badImages && images.length > 0) return NextResponse.json({ error: badImages }, { status: 400 });

  if (images.length === 0) {
    return NextResponse.json(
      { error: "At least one image is required." },
      { status: 400 }
    );
  }

  const usage = await checkAndConsumeAiUsage(auth.user.id, 1);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.message || AI_USAGE_LIMIT_MESSAGE }, { status: 429 });
  }

  // Sharp re-read of known SKU cards (advisor plan, Dec 12): the cards were
  // first read from 256 px thumbnails, which is where "1955" for 1755 came from.
  if (body.read === true) return readCards(apiKey, images);
  // "Same item?" look at a doubtful grouping spot (Dec 12 grouping rules).
  if (body.compare && typeof body.compare.a === "number") return compareItems(apiKey, images, body.compare.a);
  const withPrints = body.fingerprint === true;

  const imageContent = images.flatMap((img, i) => [
    { type: "text" as const, text: `Photo index ${i}:` },
    {
      type: "image_url" as const,
      image_url: {
        url: `data:${img.mediaType};base64,${img.data}`,
      },
    },
  ]);

  const prompt = `A reseller photographs items to sell. Between items, they
sometimes photograph a hand-written or printed number -- on a card, a tag,
a sticky note, or the outside of a clear poly bag/mailer -- to mark "this
item is done, the next photos are a new item." That marker photo shows
mainly the number itself, not a piece of clothing or merchandise being
worn/laid out for sale.

There are ${images.length} photos, indexed 0 to ${images.length - 1} in the
order shown above. Find every photo that is one of these number-marker
photos (there may be none, one, or several), and read the number/code
written on it.

Respond with ONLY a JSON object (no markdown, no extra text) in this exact
shape:

{
  "markers": [{ "index": 3, "code": "042" }, { "index": 9, "code": "043" }],
  "photos": [${withPrints ? `{ "index": 0, "shot": "front", "type": "tee", "colors": ["black"], "print": true, "fabric": "knit" }, ...` : ""}]
}

Only list photos that are genuinely a number marker -- not a regular item
photo that happens to include a price tag or size label as a secondary
detail. "code" is exactly the digits/characters visible, nothing added. If
no photo is a number marker, "markers" is [].
${withPrints ? `\n${FINGERPRINT_PROMPT.replace("N-1", String(images.length - 1))}` : `\n"photos" is always [].`}`;

  let lastError: string | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const data = await openAIPost(apiKey, {
        model: visionModel(),
        max_tokens: withPrints ? 3000 : 1000,
        response_format: { type: "json_schema", json_schema: { name: "item_dividers", strict: true, schema: DIVIDER_SCHEMA } },
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: prompt }, ...imageContent],
          },
        ],
      }) as { choices?: { message?: { content?: string } }[] };

      // An unusable answer is asked again (Dec 12: one bad answer used to
      // fail grouping for the whole batch).
      const parsed = parseDividerReply(data.choices?.[0]?.message?.content ?? "", images.length);
      if (!parsed) throw new Error("Could not read the card-finding answer.");
      return NextResponse.json(withPrints ? parsed : { markers: parsed.markers });
    } catch (err) {
      lastError = (err as Error).message;
      const isRateLimit = (err as { isRateLimit?: boolean }).isRateLimit;

      if (attempt < MAX_ATTEMPTS) {
        await delay(isRateLimit ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS * attempt);
      }
    }
  }

  return NextResponse.json(
    { error: `Request failed after ${MAX_ATTEMPTS} attempts: ${lastError}` },
    { status: 500 }
  );
}

const READ_PROMPT = (n: number) => `Each of these ${n} photos (index 0 to ${n - 1}) is a SKU card a reseller photographed: a hand-written or printed number on a card, tag, sticky note or bag. Read the number on each one carefully, digit by digit. Handwritten 1/7, 5/6/9, 3/8 and 0/O are easy to mix up: look closely.

Respond with ONLY JSON (no markdown): {"cards": [{"index": 0, "code": "1755", "sure": true}]}
"code" is exactly the digits written. "sure" is true only when every digit is clearly readable.`;

async function readCards(apiKey: string, images: { data: string; mediaType: string }[]) {
  if (images.length > 24) return NextResponse.json({ error: "Up to 24 cards at a time." }, { status: 400 });
  const content = [
    { type: "text" as const, text: READ_PROMPT(images.length) },
    ...images.flatMap((img, i) => [
      { type: "text" as const, text: `Photo index ${i}:` },
      { type: "image_url" as const, image_url: { url: `data:${img.mediaType};base64,${img.data}`, detail: "high" as const } },
    ]),
  ];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const data = await openAIPost(apiKey, { model: visionModel(), max_tokens: 600, messages: [{ role: "user", content }] }) as { choices?: { message?: { content?: string } }[] };
      return NextResponse.json({ cards: parseCardReads(data.choices?.[0]?.message?.content ?? "", images.length) });
    } catch (err) {
      if (attempt === 2) return NextResponse.json({ error: (err as Error).message }, { status: 502 });
      await delay((err as { isRateLimit?: boolean }).isRateLimit ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS);
    }
  }
  return NextResponse.json({ cards: [] });
}

const SAME_PROMPT = (a: number, n: number) => `A reseller photographs clothing items one after another. Photos 0 to ${a - 1} are set A, photos ${a} to ${n - 1} are set B. Is the item in set A the exact same physical piece as the item in set B (seen from another side, angle or close-up)? Look at colour, print/graphic, fabric, collar, buttons, pockets, labels and wear. Two different items of the same kind and colour are NOT the same piece.

Respond with ONLY JSON (no markdown): {"same": true, "sure": true}
"sure" is true only when you are confident.`;

async function compareItems(apiKey: string, images: { data: string; mediaType: string }[], a: number) {
  if (!Number.isInteger(a) || a < 1 || a >= images.length || images.length > 8) return NextResponse.json({ error: "Bad compare request." }, { status: 400 });
  const content = [
    { type: "text" as const, text: SAME_PROMPT(a, images.length) },
    ...images.flatMap((img, i) => [
      { type: "text" as const, text: `Photo ${i} (set ${i < a ? "A" : "B"}):` },
      { type: "image_url" as const, image_url: { url: `data:${img.mediaType};base64,${img.data}` } },
    ]),
  ];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const data = await openAIPost(apiKey, { model: visionModel(), max_tokens: 200, response_format: { type: "json_object" }, messages: [{ role: "user", content }] }) as { choices?: { message?: { content?: string } }[] };
      return NextResponse.json(parseSameReply(data.choices?.[0]?.message?.content ?? ""));
    } catch (err) {
      if (attempt === 2) return NextResponse.json({ error: (err as Error).message }, { status: 502 });
      await delay((err as { isRateLimit?: boolean }).isRateLimit ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS);
    }
  }
  return NextResponse.json({ same: false, sure: false });
}
