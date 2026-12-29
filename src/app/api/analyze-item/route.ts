import { imageListError } from "@/lib/input-validation";
import { logStepTiming } from "@/lib/step-timing";
import { NextRequest, NextResponse } from "next/server";
import { loadSellerHistory } from "@/lib/seller-history-server";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { analyzeGroupSmart, type InImage } from "@/lib/analyze-core";
import { loadAnalyzeContext } from "@/lib/analyze-context";
import { MAX_ANALYSIS_PHOTOS } from "@/lib/photo-plan";
import { resolveImagesForOpenAI } from "@/lib/private-photos-server";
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

  // Images inline ({data, mediaType}) or the draft's own uploaded photos by
  // link ({url}) -- Re-analyze sends every photo of the draft (Dec 2026), so
  // the AI reads the label wherever it is, not just the newly added shots.
  let body: { images?: InImage[] };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const images = body.images ?? [];
  if (images.length === 0) {
    return NextResponse.json(
      { error: "At least one image is required." },
      { status: 400 }
    );
  }
  const badImages = imageListError(images, MAX_ANALYSIS_PHOTOS);
  if (badImages) return NextResponse.json({ error: badImages }, { status: 400 });

  const usage = await checkAndConsumeAiUsage(auth.user.id, 1);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.message || AI_USAGE_LIMIT_MESSAGE }, { status: 429 });
  }

  const fillStart = Date.now();
  try {
    const resolved = await resolveImagesForOpenAI(images, auth.user.id);
    if (resolved.length === 0) return NextResponse.json({ error: "None of these photos could be read." }, { status: 400 });
    let parsed;
    let ctx: Awaited<ReturnType<typeof loadAnalyzeContext>> | null = null;
    try {
      // Same read as batch upload: tag finder picks the label shots for full detail.
      ctx = await loadAnalyzeContext(auth.supabase, auth.user.id).catch(() => null);
      parsed = await analyzeGroupSmart(apiKey, resolved, {}, ctx?.titleHints ?? "");
    } catch (err) {
      if (err instanceof SyntaxError) return NextResponse.json({ error: "Could not parse OpenAI's response." }, { status: 502 });
      throw err;
    }

    // Category item specifics, measurements, fitted title (listing quality).
    const connection = await requireEbayConnection(auth).catch(() => null);
    const enriched = await enrichVisionResult(
      apiKey,
      parsed,
      connection ? (fn) => ebayContext.run(connection, fn) : null,
      await loadSellerHistory(auth.supabase, auth.user.id),
      ctx?.teeChart ?? null,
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
