import { imageListError } from "@/lib/input-validation";
import { logStepTiming } from "@/lib/step-timing";
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { checkAndConsumeAiUsage, AI_USAGE_LIMIT_MESSAGE } from "@/lib/ai-usage";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { enrichVisionResult } from "@/lib/listing-enrich";
import { analyzeGroupSmart, rarePhoto, type InImage } from "@/lib/analyze-core";
import { askRare, withRare } from "@/lib/rare-check-server";
import { applyLearnedFixes } from "@/lib/learned-fixes";
import { loadAnalyzeContext } from "@/lib/analyze-context";
import { resolveImagesForOpenAI } from "@/lib/private-photos-server";
import { defaultPriceDeps, lookupPrice, priceInputFor } from "@/lib/price-lookup-server";

export const runtime = "nodejs";
// Vision + category specifics fill can take a while on big photo sets.
export const maxDuration = 60;

/** How long the answer waits for a price that's still coming after the fill. */
const PRICE_WAIT_MS = 4000;

async function timedPrice<T>(fn: () => Promise<T>, timings: Record<string, number>): Promise<T | null> {
  const t = Date.now();
  try {
    return await fn();
  } catch {
    return null;
  } finally {
    timings.priceMs = Date.now() - t;
  }
}

function withinMs<T>(p: Promise<T | null>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(null); });
  });
}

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

  // price (optional, Dec 18): the browser's small front-photo copy (or the
  // uploaded photo's link) for eBay's image search. When sent, the price lookup runs alongside the category /
  // specifics fill and comes back on the result (`pricing`).
  let body: { groups?: { images: InImage[]; price?: { image?: string; imageUrl?: string; isHeavy?: boolean } }[] };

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
  const { rules, history, titleHints, teeChart } = ctx;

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
      const rareP = askRare(apiKey, result, rarePhoto(result, images));
      const priceHint = groups[i].price;
      const pricingP = priceHint && typeof priceHint === "object"
        ? timedPrice(() => lookupPrice(priceInputFor(applyLearnedFixes(result, rules), priceHint), defaultPriceDeps(auth.supabase, auth.user!.id, connection)), timings)
        : null;
      const filled = applyLearnedFixes(await enrichVisionResult(apiKey, result, runWithEbay, history, teeChart ?? null), rules);
      timings.enrichMs = Date.now() - t;
      // Waits at most PRICE_WAIT_MS past the fill; a late or failed lookup is
      // left to the browser (it asks /api/pricing/suggest as before).
      const [pricing, enriched] = await Promise.all([
        pricingP ? withinMs(pricingP, PRICE_WAIT_MS) : null,
        withRare(filled, rareP, timings),
      ]);
      if (pricing) (enriched as Record<string, unknown>).pricing = pricing;
      // Per-stage timings: returned to the page and logged for Vercel logs.
      console.log(JSON.stringify({ event: "analyze_item", ...timings }));
      results.push({ ...enriched, timings });
      await logStepTiming(auth.supabase, auth.user.id, "ai_fill", Date.now() - fillStart, { ok: true, photos: images.length, visionMs: timings.visionMs, enrichMs: timings.enrichMs, rare: timings.rare, rareWaitMs: timings.rareWaitMs, ...(timings.priceMs !== undefined ? { priceMs: timings.priceMs, priced: "pricing" in enriched ? 1 : 0 } : {}), route: "batch" });
    } catch (err) {
      results.push({ error: (err as Error).message, rateLimited: !!(err as { isRateLimit?: boolean }).isRateLimit, timings });
      await logStepTiming(auth.supabase, auth.user.id, "ai_fill", Date.now() - fillStart, { ok: false, route: "batch" });
    }

  }

  return NextResponse.json({ results });
}
