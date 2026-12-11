// Suggested answers to buyers' Best Offers (round 5, Dec 11, 2026). Built
// only from the seller's own numbers: asking price, their saved offer floor
// and how long the item has been up. Never sends anything by itself: the
// seller taps to send (one at a time or "Answer all"). Pure, tested.

export type OfferAction = "accept" | "counter" | "decline";

export interface OfferSuggestInput {
  asking: number | null;
  offer: number | null;
  /** The seller's saved lowest offer (Best Offer floor), if any. */
  floor?: number | null;
  /** Days the item has been listed, if known. */
  ageDays?: number | null;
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

  if (pct >= 0.9) return { action: "accept", reason: `Within 10% of your price (${Math.round(pct * 100)}%).` };
  if (offer >= target && age != null && age >= 60) {
    return { action: "accept", reason: `At or above ${floor ? "your lowest offer" : "80% of your price"}, and it's been up ${age} days.` };
  }
  if (pct < 0.3) return { action: "decline", reason: `Only ${Math.round(pct * 100)}% of your price. A counter this far apart rarely sells.` };
  // Counter: meet in the middle, never under the floor (or 80% without one);
  // items up 90+ days lean closer to the buyer.
  const lean = age != null && age >= 90 ? 0.4 : 0.5;
  const mid = offer + (asking - offer) * lean;
  const p = ninetyNine(Math.max(target, mid), offer, asking);
  if (p == null) return { action: "accept", reason: "Too close to your price to counter." };
  const why = offer < target
    ? `Below ${floor ? `your lowest offer (${money(floor)})` : "80% of your price"}. Countering keeps the buyer talking.`
    : `Meets the buyer partway${age != null && age >= 90 ? ` (up ${age} days, so it leans toward the buyer)` : ""}.`;
  return { action: "counter", counterPrice: p, reason: why };
}

export function suggestionLabel(s: OfferSuggestion): string {
  return s.action === "accept" ? "Accept" : s.action === "decline" ? "Decline" : `Counter at ${money(s.counterPrice ?? 0)}`;
}
