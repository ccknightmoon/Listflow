// Suggested answers to buyers' Best Offers (round 5, Dec 11, 2026). Built
// only from the seller's own numbers: asking price, their saved offer floor
// and how long the item has been up. Never sends anything by itself: the
// seller taps to send (one at a time or "Answer all"). Pure, tested.

import { EBAY_STANDARD_FEE_PERCENT, estimateEbayFee } from "@/lib/ebay-fees";

export type OfferAction = "accept" | "counter" | "decline";

/** Own past-sales numbers for the item (offer-comps.ts). Only "sure" ones change advice. */
export interface OfferCompsLite {
  median: number;
  count: number;
  high?: number;
  confidence: "sure" | "rough";
}

export interface OfferSuggestInput {
  asking: number | null;
  offer: number | null;
  /** The seller's saved lowest offer (Best Offer floor), if any. */
  floor?: number | null;
  /** Days the item has been listed, if known. */
  ageDays?: number | null;
  /** Own past sales like this item (offer advisor, Dec 17, 2026). */
  comps?: OfferCompsLite | null;
  /** What the seller paid, if saved. */
  cost?: number | null;
  feePercent?: number | null;
}

export interface OfferSuggestion { action: OfferAction; counterPrice?: number; reason: string }

const money = (n: number) => `$${n.toFixed(2)}`;
/** Target rounded to end in .99, kept strictly between the offer and the ask. */
function ninetyNine(target: number, offer: number, asking: number): number | null {
  let p = Math.floor(target) + 0.99;
  if (p >= asking) p = asking - 0.01;
  p = Math.round(p * 100) / 100;
  return p > offer && p < asking ? p : null;
}

export function suggestOfferAnswer(i: OfferSuggestInput): OfferSuggestion | null {
  const asking = Number(i.asking), offer = Number(i.offer);
  if (!(asking > 0) || !(offer > 0)) return null;
  const pct = offer / asking;
  const floor = i.floor != null && Number(i.floor) > 0 && Number(i.floor) < asking ? Number(i.floor) : null;
  const age = i.ageDays != null && Number.isFinite(i.ageDays) ? Math.max(0, Math.round(i.ageDays)) : null;
  const target = floor ?? Math.round(asking * 0.8 * 100) / 100;
  // Never suggest accepting if the seller would keep under $8 (unless even the asking price keeps under $8).
  const keepTooLow = keepAfterFees(offer, i.cost, i.feePercent) < MIN_KEEP && keepAfterFees(asking, i.cost, i.feePercent) >= MIN_KEEP;
  const counterAt = (t: number, why: string, min = target): OfferSuggestion | null => {
    const p = ninetyNine(Math.max(min, t), offer, asking);
    return p == null ? null : { action: "counter", counterPrice: p, reason: why };
  };
  if (keepTooLow && pct >= 0.3) {
    const c = counterAt(offer + (asking - offer) * 0.5, `You'd keep only ${money(keepAfterFees(offer, i.cost, i.feePercent))} after eBay fees. Countering keeps the buyer talking.`);
    if (c) return c;
  }
  const comps = i.comps && i.comps.confidence === "sure" && i.comps.median > 0 && i.comps.count >= 2 ? i.comps : null;
  if (comps && pct >= 0.3 && !keepTooLow) {
    // With sure past sales they set the bar; only a real floor still holds.
    const m = comps.median, sales = `${comps.count} past sales like this`, min = floor ?? 0;
    if (offer >= m && offer >= min) return { action: "accept", reason: `At or above the ${money(m)} middle of your ${sales}.` };
    if (asking > m * 1.3) {
      const c = counterAt(m, `Your price is high for what this sells for (middle of your ${sales}: ${money(m)}). Countering near that.`, min);
      if (c) return c;
    }
    if (offer >= m * 0.9 && offer >= min && age != null && age >= 30) return { action: "accept", reason: `Close to the ${money(m)} middle of your ${sales}, and it's been up ${age} days.` };
    if (offer >= m * 0.9) {
      const c = counterAt(m, `Close to the ${money(m)} middle of your ${sales}.`, min);
      if (c) return c;
    } else {
      const c = counterAt(offer + (m - offer) / 2, `Well under the ${money(m)} middle of your ${sales}. Meets the buyer partway.`, min);
      if (c) return c;
    }
  }

  if (pct >= 0.9 && !keepTooLow) return { action: "accept", reason: `Within 10% of your price (${Math.round(pct * 100)}%).` };
  if (offer >= target && age != null && age >= 60 && !keepTooLow) {
    return { action: "accept", reason: `At or above ${floor ? "your lowest offer" : "80% of your price"}, and it's been up ${age} days.` };
  }
  if (pct < 0.3) return { action: "decline", reason: `Only ${Math.round(pct * 100)}% of your price. A counter this far apart rarely sells.` };
  // Counter: meet in the middle, never under the floor (or 80% without one);
  // items up 90+ days lean closer to the buyer.
  const lean = age != null && age >= 90 ? 0.4 : 0.5;
  const mid = offer + (asking - offer) * lean;
  const p = ninetyNine(Math.max(target, mid), offer, asking);
  if (p == null) return keepTooLow ? null : { action: "accept", reason: "Too close to your price to counter." };
  const why = offer < target
    ? `Below ${floor ? `your lowest offer (${money(floor)})` : "80% of your price"}. Countering keeps the buyer talking.`
    : `Meets the buyer partway${age != null && age >= 90 ? ` (up ${age} days, so it leans toward the buyer)` : ""}.`;
  return { action: "counter", counterPrice: p, reason: why };
}

export function suggestionLabel(s: OfferSuggestion): string {
  return s.action === "accept" ? "Accept" : s.action === "decline" ? "Decline" : `Counter at ${money(s.counterPrice ?? 0)}`;
}

// ---- Offer advisor verdict (Dec 17, 2026) ----

/** Never call an offer good if the seller keeps less than this after fees and cost. */
export const MIN_KEEP = 8;

/** About what the seller keeps: offer minus eBay's cut (fee % + per-order fee) minus cost. */
export function keepAfterFees(amount: number, cost?: number | null, feePercent?: number | null): number {
  const pct = feePercent != null && Number.isFinite(feePercent) && feePercent >= 0 ? feePercent : EBAY_STANDARD_FEE_PERCENT;
  const c = cost != null && Number.isFinite(cost) && cost > 0 ? cost : 0;
  return Math.round((amount - estimateEbayFee(amount, pct) - c) * 100) / 100;
}

export type OfferVerdict = "good" | "fair" | "low" | "too_low";

export interface OfferJudgement {
  verdict: OfferVerdict;
  /** One line naming what the verdict is based on. */
  reason: string;
  keep: number;
  pct: number | null;
}

export interface JudgeInput extends OfferSuggestInput {
  watchers?: number | null;
}

const STEPS: OfferVerdict[] = ["too_low", "low", "fair", "good"];

/**
 * Good / Fair / Low / Too low. Only "sure" past sales move it; otherwise it's
 * judged on the floor and asking price, and the reason says so.
 */
export function judgeOffer(i: JudgeInput): OfferJudgement | null {
  const asking = Number(i.asking), offer = Number(i.offer);
  if (!(asking > 0) || !(offer > 0)) return null;
  const pct = offer / asking;
  const pctText = `${Math.round(pct * 100)}% of asking`;
  const floor = i.floor != null && Number(i.floor) > 0 && Number(i.floor) < asking ? Number(i.floor) : null;
  const target = floor ?? asking * 0.8; // used only without sure past sales
  const keep = keepAfterFees(offer, i.cost, i.feePercent);
  const comps = i.comps && i.comps.confidence === "sure" && i.comps.median > 0 && i.comps.count >= 2 ? i.comps : null;

  if (floor != null && offer < floor) return { verdict: "too_low", reason: `Under your lowest offer (${money(floor)}) · ${pctText}`, keep, pct };
  if (keep < MIN_KEEP && keepAfterFees(asking, i.cost, i.feePercent) >= MIN_KEEP) return { verdict: "too_low", reason: `You'd keep only ${money(keep)} · ${pctText}`, keep, pct };
  if (pct < 0.5) return { verdict: "too_low", reason: `Less than half your price · ${pctText}`, keep, pct };

  let verdict: OfferVerdict;
  let reason: string;
  if (comps) {
    const m = comps.median;
    if (offer >= m) { verdict = "good"; reason = `At or above what you've sold these for (${money(m)})`; }
    else if (offer >= m * 0.9) { verdict = "fair"; reason = `Near what you've sold these for (${money(m)})`; }
    else { verdict = "low"; reason = `Below what you've sold these for (${money(m)})`; }
  } else if (pct >= 0.9) { verdict = "good"; reason = "Close to your asking price"; }
  else if (offer >= target) { verdict = "fair"; reason = floor ? "At or above your lowest offer" : "At least 80% of your price"; }
  else { verdict = "low"; reason = floor ? "Above your lowest offer, but well under your price" : "Under 80% of your price"; }

  // Nudges: interested watchers on a new listing = hold firmer; long-unsold with nobody watching = bend.
  const age = i.ageDays != null && Number.isFinite(i.ageDays) ? i.ageDays : null;
  const w = i.watchers != null && Number.isFinite(i.watchers) ? i.watchers : null;
  let idx = STEPS.indexOf(verdict);
  if (w != null && w >= 3 && age != null && age < 30 && idx > 1) { idx--; reason += ` · ${w} people watching`; }
  else if (w === 0 && age != null && age >= 90 && idx < 3) { idx++; reason += ` · up ${Math.round(age)} days, nobody watching`; }
  return { verdict: STEPS[idx], reason: `${reason} · ${pctText}`, keep, pct };
}

export const VERDICT_LABEL: Record<OfferVerdict, string> = { good: "Good", fair: "Fair", low: "Low", too_low: "Too low" };
