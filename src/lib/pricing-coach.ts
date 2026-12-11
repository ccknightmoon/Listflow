// Pricing coach (release/v3): live items priced well above what the seller
// has actually sold similar items for (own-sales-pricing.ts matching: same
// brand + type/title words). Suggests a price; NEVER changes anything — the
// seller taps "Adjust" (the normal price edit) or ignores it. The suggestion
// is never under the item's own offer floor or cost.
import { ownSalesSummary, type OwnSale } from "@/lib/own-sales-pricing";

export interface CoachItem {
  listingId: string;
  draftId: string | null;
  title: string;
  price: number;
  brand: string | null;
  itemType: string | null;
  size: string | null;
  floor: number | null;
  cost: number | null;
  listedAt: string | null;
}

export interface CoachFlag {
  listingId: string;
  draftId: string | null;
  title: string;
  price: number;
  suggested: number;
  soldCount: number;
  soldMedian: number;
  soldLow: number;
  soldHigh: number;
  overBy: number; // % above the median (under-priced flags: % below it)
  reason: string;
  /** "under" = priced well BELOW what the seller usually gets (raise suggestion). Missing = over. */
  direction?: "over" | "under";
}

/** Flag when ≥2 comparable sales and the price is ≥40% and ≥$5 above their median. */
export const OVER_PCT = 40;
export const OVER_MIN = 5;

/** A friendly .99 price ~10% above the median, never under floor/cost and never above the current price. */
export function suggestPrice(median: number, item: Pick<CoachItem, "price" | "floor" | "cost">): number {
  let p = Math.ceil(median * 1.1) - 0.01;
  if (p < 0.99) p = 0.99;
  const min = Math.max(item.floor ?? 0, item.cost ?? 0);
  if (p < min) p = Math.ceil(min * 100) / 100;
  return Math.round(Math.min(p, item.price) * 100) / 100;
}

export function coachFlags(items: CoachItem[], sales: OwnSale[], max = 50): CoachFlag[] {
  const out: CoachFlag[] = [];
  for (const it of items) {
    if (!(it.price > 0)) continue;
    const s = ownSalesSummary({ title: it.title, brand: it.brand ?? "", itemType: it.itemType ?? "", size: it.size ?? "" }, sales.filter((x) => x.listingId !== it.listingId));
    if (!s || s.count < 2) continue;
    const over = ((it.price - s.median) / s.median) * 100;
    if (over < OVER_PCT || it.price - s.median < OVER_MIN) continue;
    const suggested = suggestPrice(s.median, it);
    if (suggested >= it.price - 0.5) continue; // floor/cost leave nothing to adjust
    out.push({
      listingId: it.listingId, draftId: it.draftId, title: it.title, price: it.price, suggested,
      soldCount: s.count, soldMedian: s.median, soldLow: s.low, soldHigh: s.high, overBy: Math.round(over),
      reason: `You sold ${s.count} like this for $${s.low.toFixed(2)}–$${s.high.toFixed(2)} (typical $${s.median.toFixed(2)}); this one is ${Math.round(over)}% higher.`,
    });
  }
  return out.sort((a, b) => b.overBy - a.overBy).slice(0, max);
}

// ---- Under-priced (round-3 upgrade 9): the reverse check. Read-only; the
// seller taps Raise (same price update as editing by hand), never automatic.

/** Flag when 3+ comparable sales and the price is 30%+ and $5+ below their median. */
export const UNDER_PCT = 30;
export const UNDER_MIN = 5;
export const UNDER_MIN_SALES = 3;
/** Only fairly new listings: older ones were often lowered on purpose (price drops, aging). */
export const UNDER_MAX_AGE_DAYS = 60;

/** A friendly .99 price just under the median, never below the current price. */
export function suggestRaise(median: number, price: number): number {
  const p = Math.max(Math.floor(median) - 0.01, 0.99);
  return Math.round(Math.max(p, price) * 100) / 100;
}

export function underpricedFlags(items: CoachItem[], sales: OwnSale[], now = Date.now(), max = 50): CoachFlag[] {
  const out: CoachFlag[] = [];
  for (const it of items) {
    if (!(it.price > 0)) continue;
    const t = it.listedAt ? Date.parse(it.listedAt) : NaN;
    if (!Number.isFinite(t) || now - t > UNDER_MAX_AGE_DAYS * 86_400_000) continue; // unknown age = skip
    const s = ownSalesSummary({ title: it.title, brand: it.brand ?? "", itemType: it.itemType ?? "", size: it.size ?? "" }, sales.filter((x) => x.listingId !== it.listingId));
    if (!s || s.count < UNDER_MIN_SALES || !(s.median > 0)) continue;
    const under = ((s.median - it.price) / s.median) * 100;
    if (under < UNDER_PCT || s.median - it.price < UNDER_MIN) continue;
    const suggested = suggestRaise(s.median, it.price);
    if (suggested < it.price + 2) continue;
    out.push({
      listingId: it.listingId, draftId: it.draftId, title: it.title, price: it.price, suggested,
      soldCount: s.count, soldMedian: s.median, soldLow: s.low, soldHigh: s.high, overBy: Math.round(under), direction: "under",
      reason: `You sold ${s.count} like this for $${s.low.toFixed(2)}–$${s.high.toFixed(2)} (typical $${s.median.toFixed(2)}); this one is ${Math.round(under)}% lower.`,
    });
  }
  return out.sort((a, b) => (b.soldMedian - b.price) - (a.soldMedian - a.price)).slice(0, max);
}
