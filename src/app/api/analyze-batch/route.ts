import { imageListError } from "@/lib/input-validation";
import { logStepTiming } from "@/lib/step-timing";
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { checkAndConsumeAiUsage, AI_USAGE_LIMIT_MESSAGE } from "@/lib/ai-usage";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { enrichVisionResult } from "@/lib/listing-enrich";
import { analyzeGroupSmart, type InImage } from "@/lib/analyze-core";
import { applyLearnedFixes } from "@/lib/learned-fixes";
import { loadAnalyzeContext } from "@/lib/analyze-context";
import { resolveImagesForOpenAI } from "@/lib/private-photos-server";

export const runtime = "nodejs";
// Vision + category specifics fill can take a while on big photo sets.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const gated = await planGate(auth.user.id, "ai", "bulk");
  if (gated) return gated;

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured on the server." },
      { status: 500 }
    );
  }

  let body: { groups?: { images: InImage[] }[] };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const groups = body.groups ?? [];
  if (!Array.isArray(groups) || groups.length > 50) {
    return NextResponse.json({ error: "Send 1–50 items per request." }, { status: 400 });
  }
  for (const g of groups) {
    const bad = imageListError((g as { images?: unknown } | null)?.images, 24);
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });
  }

  if (groups.length === 0) {
    return NextResponse.json(
      { error: "At least one group is required." },
      { status: 400 }
    );
  }

  // Each group here is one real OpenAI call, so the usage cap is consumed
  // per-group, not per-request -- a 20-item batch should count as 20, not 1.
  // If the whole batch doesn't fit this month's remaining budget, process as
  // many groups as still fit (consuming exactly that many) and mark the rest
  // capped, rather than failing the entire batch over a partial shortfall.
  const requested = groups.length;
  // Speed plan P1-3: the usage check, the eBay connection and the seller's
  // learned fixes/history (cached for a minute) load at the same time.
  const [usage, connection, ctx] = await Promise.all([
    checkAndConsumeAiUsage(auth.user.id, requested),
    requireEbayConnection(auth).catch(() => null),
    loadAnalyzeContext(auth.supabase, auth.user.id),
  ]);
  let processLimit = requested;
  if (!usage.allowed) {
    processLimit = usage.remaining;
    if (processLimit > 0) {
      await checkAndConsumeAiUsage(auth.user.id, processLimit);
    }
  }

  const results = [];
  const runWithEbay = connection ? <T,>(fn: () => Promise<T>) => ebayContext.run(connection, fn) : null;

  // "Learn my fixes": [] unless the seller turned it on (migration 043).
  // "AI learns your history": null unless switched on (migration 053).
  const { rules, history, titleHints } = ctx;

  for (let i = 0; i < groups.length; i++) {
    if (i >= processLimit) {
      results.push({ error: usage.message || AI_USAGE_LIMIT_MESSAGE });
      continue;
    }
    const timings: Record<string, number> = {};
    const fillStart = Date.now();
    try {
      const images = await resolveImagesForOpenAI(groups[i].images ?? [], auth.user.id);
      const result = await analyzeGroupSmart(apiKey, images, timings, titleHints ?? "");
      const t = Date.now();
      const enriched = applyLearnedFixes(await enrichVisionResult(apiKey, result, runWithEbay, history), rules);
      timings.enrichMs = Date.now() - t;
      // Per-stage timings: returned to the page and logged for Vercel logs.
      console.log(JSON.stringify({ event: "analyze_item", ...timings }));
      results.push({ ...enriched, timings });
      await logStepTiming(auth.supabase, auth.user.id, "ai_fill", Date.now() - fillStart, { ok: true, photos: images.length, visionMs: timings.visionMs, enrichMs: timings.enrichMs, route: "batch" });
    } catch (err) {
      results.push({ error: (err as Error).message, rateLimited: !!(err as { isRateLimit?: boolean }).isRateLimit, timings });
      await logStepTiming(auth.supabase, auth.user.id, "ai_fill", Date.now() - fillStart, { ok: false, route: "batch" });
    }

  }

  return NextResponse.json({ results });
}
