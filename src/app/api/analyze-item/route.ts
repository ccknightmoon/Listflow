import { imageListError } from "@/lib/input-validation";
import { logStepTiming } from "@/lib/step-timing";
import { visionModel } from "@/lib/ai-models";
import { NextRequest, NextResponse } from "next/server";
import { loadSellerHistory } from "@/lib/seller-history-server";
import { openAIPost } from "@/lib/openai-request";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { ITEM_VISION_PROMPT } from "@/lib/vision-prompt";
import { checkAndConsumeAiUsage, AI_USAGE_LIMIT_MESSAGE } from "@/lib/ai-usage";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { enrichVisionResult } from "@/lib/listing-enrich";

export const runtime = "nodejs";
// Vision + category specifics fill can take a while on big photo sets.
export const maxDuration = 60;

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

  let body: { images?: { data: string; mediaType: string }[] };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const images = body.images ?? [];
  const badImages = imageListError(images, 24);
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

  const imageContent = images.map((img) => ({
    type: "image_url" as const,
    image_url: { url: `data:${img.mediaType};base64,${img.data}` },
  }));

  const fillStart = Date.now();
  try {
    const data = await openAIPost(apiKey, {
      model: visionModel(),
      max_tokens: 2000,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: ITEM_VISION_PROMPT }, ...imageContent],
        },
      ],
    }) as { choices?: { message?: { content?: string } }[] };

    const rawText = data.choices?.[0]?.message?.content ?? "";
    const cleaned = rawText.replace(/```json|```/g, "").trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return NextResponse.json(
        { error: "Could not parse OpenAI's response.", raw: rawText },
        { status: 502 }
      );
    }

    // Category item specifics, measurements, fitted title (listing quality).
    const connection = await requireEbayConnection(auth).catch(() => null);
    const enriched = await enrichVisionResult(
      apiKey,
      parsed,
      connection ? (fn) => ebayContext.run(connection, fn) : null,
      await loadSellerHistory(auth.supabase, auth.user.id),
    );
    await logStepTiming(auth.supabase, auth.user.id, "ai_fill", Date.now() - fillStart, { ok: true, photos: images.length, route: "item" });
    return NextResponse.json(enriched);
  } catch (err) {
    return NextResponse.json(
      { error: `Request failed: ${(err as Error).message}` },
      { status: 500 }
    );
  }
}
