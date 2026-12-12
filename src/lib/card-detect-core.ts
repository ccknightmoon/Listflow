// SKU-card search + "what each photo shows" in one AI call, shared by the
// Batch Upload page (/api/detect-item-dividers, data URLs) and the server
// queue (iPhone shortcut and "Finish without me", photo URLs) so both read
// cards the same way (Dec 12, 2026).
import { openAIPost } from "@/lib/openai-request";
import { DIVIDER_SCHEMA, parseDividerReply } from "@/lib/divider-reply";
import { FINGERPRINT_PROMPT, type Fingerprint } from "@/lib/photo-fingerprint";
import { visionModel } from "@/lib/ai-models";

export const CARD_DETECT_ATTEMPTS = 3;
const RATE_LIMIT_DELAY_MS = 15000;
const RETRY_DELAY_MS = 2000;

export function dividerPrompt(count: number, withPrints: boolean): string {
  return `A reseller photographs items to sell. Between items, they
sometimes photograph a hand-written or printed number -- on a card, a tag,
a sticky note, or the outside of a clear poly bag/mailer -- to mark "this
item is done, the next photos are a new item." That marker photo shows
mainly the number itself, not a piece of clothing or merchandise being
worn/laid out for sale.

There are ${count} photos, indexed 0 to ${count - 1} in the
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
${withPrints ? `\n${FINGERPRINT_PROMPT.replace("N-1", String(count - 1))}` : `\n"photos" is always [].`}`;
}

export interface CardDetectResult {
  markers: Array<{ index: number; code: string }>;
  fingerprints: Array<Fingerprint | null>;
}

/**
 * One chunk of photos (URL or data URL each). An unusable answer is asked
 * again; after the last attempt it throws (the error keeps outOfCredit /
 * isRateLimit from openAIPost so callers can tell why).
 */
export async function detectCardsCore(
  apiKey: string,
  imageUrls: string[],
  opts: { fingerprint?: boolean; detail?: "low" | "auto" | "high"; attempts?: number; delay?: (ms: number) => Promise<unknown> } = {},
): Promise<CardDetectResult> {
  const withPrints = opts.fingerprint === true;
  const wait = opts.delay ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const imageContent = imageUrls.flatMap((url, i) => [
    { type: "text" as const, text: `Photo index ${i}:` },
    { type: "image_url" as const, image_url: opts.detail ? { url, detail: opts.detail } : { url } },
  ]);
  const attempts = opts.attempts ?? CARD_DETECT_ATTEMPTS;
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const data = await openAIPost(apiKey, {
        model: visionModel(),
        max_tokens: withPrints ? 3000 : 1000,
        response_format: { type: "json_schema", json_schema: { name: "item_dividers", strict: true, schema: DIVIDER_SCHEMA } },
        messages: [{ role: "user", content: [{ type: "text", text: dividerPrompt(imageUrls.length, withPrints) }, ...imageContent] }],
      }) as { choices?: { message?: { content?: string } }[] };
      // Dec 12: one bad answer used to fail grouping for the whole batch.
      const parsed = parseDividerReply(data.choices?.[0]?.message?.content ?? "", imageUrls.length);
      if (!parsed) throw new Error("Could not read the card-finding answer.");
      return parsed;
    } catch (err) {
      lastError = err;
      // No credit left: asking again can't help. A rate limit goes back to
      // the caller when it can't afford to wait (server queue, attempts < 3).
      if ((err as { outOfCredit?: boolean })?.outOfCredit) throw err;
      if ((err as { isRateLimit?: boolean })?.isRateLimit && attempts < CARD_DETECT_ATTEMPTS) throw err;
      if (attempt < attempts) await wait((err as { isRateLimit?: boolean })?.isRateLimit ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Card search failed.");
}
