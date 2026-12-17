// Offer advisor helpers for the Offers page (Dec 17, 2026). Pure.
import { summarizeComps, confidenceFor, MIN_ITEM_SALES, MIN_BRAND_KIND_SALES, type OfferComps } from "@/lib/offer-comps";
import type { OfferCompsLite, OfferSuggestion, OfferVerdict } from "@/lib/offer-suggest";

/** The comparison after the seller tapped "Not like this one" on some past sales. */
export function applyExclusions(c: OfferComps | null, excluded: readonly string[] | undefined): OfferComps | null {
  if (!c || !c.tier || !excluded?.length) return c;
  const left = c.matches.filter((m) => !excluded.includes(m.listingId));
  if (left.length === c.matches.length) return c;
  const min = c.tier === "item" ? MIN_ITEM_SALES : MIN_BRAND_KIND_SALES;
  const r = left.length >= min ? summarizeComps(left) : null;
  if (!r) return { ...c, tier: null, confidence: null, summary: null, matches: [], single: null, emptyReason: "Not enough past sales left after the ones you took out." };
  return { ...c, summary: r.summary, matches: r.kept, confidence: confidenceFor(c.tier, r.kept, r.summary) };
}

export function compsLite(c: OfferComps | null): OfferCompsLite | null {
  if (!c?.tier || !c.summary || !c.confidence) return null;
  return { median: c.summary.median, count: c.summary.count, high: c.summary.high, confidence: c.confidence };
}

/** "You sold 4 like it: $38–$55, middle $45". */
export function pastSalesLine(c: OfferComps | null): string | null {
  if (!c) return null;
  const $ = (n: number) => `$${n % 1 ? n.toFixed(2) : n.toFixed(0)}`;
  if (c.tier && c.summary) {
    const s = c.summary;
    if (s.count === 2) return `You sold 2 like it: ${$(s.low)} and ${$(s.high)}`;
    return `You sold ${s.count} like it: ${$(s.low)}–${$(s.high)}, middle ${$(s.median)}`;
  }
  if (c.single) return `You sold one like this for ${$(c.single.price)}`;
  return null;
}

export const TIER_LABEL = { item: "Same item", brandKind: "Same brand and kind" } as const;
export const CONFIDENCE_LABEL = { sure: "Sure", rough: "Rough guide" } as const;

export interface AnswerAllEntry<T> { item: T; sug: OfferSuggestion; verdict: OfferVerdict | null; pct: number | null; sure: boolean }

/**
 * Which offers "Answer all" sends. Leaves for the seller: anything judged
 * "Too low", and any Accept not backed by "sure" past sales or 90%+ of asking.
 */
export function answerAllPlan<T>(entries: AnswerAllEntry<T>[]): { send: AnswerAllEntry<T>[]; left: AnswerAllEntry<T>[] } {
  const send: AnswerAllEntry<T>[] = [], left: AnswerAllEntry<T>[] = [];
  for (const e of entries) {
    const skip = e.verdict === "too_low" || (e.sug.action === "accept" && !e.sure && !(e.pct != null && e.pct >= 0.9));
    (skip ? left : send).push(e);
  }
  return { send, left };
}

/** Where things sit on the floor-to-asking bar, 0..1. Null when the bar shouldn't show. */
export function barPositions(i: { floor: number | null; asking: number | null; offer: number | null; low: number; high: number }): { offer: number; low: number; high: number; start: number } | null {
  const asking = Number(i.asking), offer = Number(i.offer);
  if (!(asking > 0) || !(offer > 0)) return null;
  const start = Math.min(i.floor ?? asking * 0.5, offer, i.low) * 0.95;
  const end = Math.max(asking, i.high, offer);
  if (!(end > start)) return null;
  const at = (v: number) => Math.min(1, Math.max(0, (v - start) / (end - start)));
  return { offer: at(offer), low: at(i.low), high: at(i.high), start: at(i.floor ?? start) };
}
