// Bundle offers to recent buyers (release/v3): a buyer who bought in the last
// N days gets ONE friendly eBay message suggesting up to 3 of your live items
// like the one they bought (same brand or type), with a bundle price if they
// add them to their cart and use eBay's "Request total" (combined invoice).
// OFF by default: Settings switch + env BUNDLE_OFFERS_ENABLED=1 + the
// commerce.message permission. Preview is read-only.
//
// Money rules: the bundle price is the sum of the list prices minus the %,
// but never below the sum of each item's own floor (Best Offer floor) and
// cost — when that clamps the saving under 5%, no offer is made. Items with
// no floor and no cost are never included (same rule as offers to watchers).
import type { BundleOfferSettings } from "@/lib/v3-settings";

export interface RecentBuyer {
  username: string;
  lastOrderAt: string;
  boughtItemIds: string[];
  boughtBrands: string[];
  boughtTypes: string[];
}

export interface LiveForBundle {
  listingId: string;
  title: string;
  price: number;
  brand: string | null;
  itemType: string | null;
  floor: number | null;
  cost: number | null;
}

export interface BundlePlanItem {
  buyer: string;
  items: Array<{ listingId: string; title: string; price: number }>;
  listTotal: number;
  bundlePrice: number;
  percentOff: number;
  message: string;
  referenceItemId: string;
}

export type BundleSkip = "already_messaged" | "no_matching_items" | "floor_leaves_no_saving" | "limit";

const DAY = 86_400_000;
const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const cents = (n: number) => Math.round(n * 100);

/** Lowest acceptable price for one item: its floor or cost (whichever is higher); null = not eligible. */
export function minFor(i: LiveForBundle): number | null {
  const parts = [i.floor, i.cost].filter((x): x is number => typeof x === "number" && x > 0);
  return parts.length ? Math.max(...parts) : null;
}

export function bundlePrice(items: LiveForBundle[], percentOff: number): { price: number; percentOff: number } | null {
  const total = items.reduce((t, i) => t + cents(i.price), 0);
  const mins = items.map(minFor);
  if (mins.some((m) => m === null)) return null;
  const minTotal = (mins as number[]).reduce((t, m) => t + cents(m), 0);
  let target = Math.floor(total * (1 - percentOff / 100));
  if (target < minTotal) target = minTotal;
  const realPct = Math.floor(((total - target) / total) * 100);
  if (realPct < 5) return null;
  return { price: target / 100, percentOff: realPct };
}

export function bundleMessage(buyer: string, items: Array<{ title: string; listingId: string }>, price: number, pct: number): string {
  const list = items.map((i) => `• ${i.title} — https://www.ebay.com/itm/${i.listingId}`).join("\n");
  return `Hi ${buyer}, thank you for your order! In case you like these too, I can do all ${items.length} for $${price.toFixed(2)} (${pct}% off), shipped together:\n${list}\nIf you'd like them, add them to your cart and use "Request total" — I'll send the combined price. No pressure at all!`.slice(0, 2000);
}

export function planBundles(s: BundleOfferSettings, buyers: RecentBuyer[], live: LiveForBundle[], lastSent: Map<string, number>, now: number): { offers: BundlePlanItem[]; skipped: Array<{ buyer: string; reason: BundleSkip }> } {
  const offers: BundlePlanItem[] = [];
  const skipped: Array<{ buyer: string; reason: BundleSkip }> = [];
  const recent = buyers.filter((b) => now - Date.parse(b.lastOrderAt) <= s.windowDays * DAY).sort((a, b) => Date.parse(b.lastOrderAt) - Date.parse(a.lastOrderAt));
  for (const b of recent) {
    const last = lastSent.get(norm(b.username));
    if (last !== undefined && now - last < 30 * DAY) { skipped.push({ buyer: b.username, reason: "already_messaged" }); continue; }
    const brands = new Set(b.boughtBrands.map(norm).filter((x) => x && x !== "unbranded"));
    const types = new Set(b.boughtTypes.map(norm).filter(Boolean));
    const bought = new Set(b.boughtItemIds);
    const pool = live
      .filter((i) => !bought.has(i.listingId) && minFor(i) !== null && i.price > 0)
      .map((i) => ({ i, score: (brands.has(norm(i.brand)) ? 2 : 0) + (types.has(norm(i.itemType)) ? 1 : 0) }))
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score || y.i.price - x.i.price)
      .slice(0, 3)
      .map((x) => x.i);
    if (pool.length < 2) { skipped.push({ buyer: b.username, reason: "no_matching_items" }); continue; }
    const p = bundlePrice(pool, s.percentOff);
    if (!p) { skipped.push({ buyer: b.username, reason: "floor_leaves_no_saving" }); continue; }
    if (offers.length >= s.maxPerRun) { skipped.push({ buyer: b.username, reason: "limit" }); continue; }
    const items = pool.map((i) => ({ listingId: i.listingId, title: i.title, price: i.price }));
    offers.push({
      buyer: b.username,
      items,
      listTotal: Math.round(pool.reduce((t, i) => t + i.price, 0) * 100) / 100,
      bundlePrice: p.price,
      percentOff: p.percentOff,
      message: bundleMessage(b.username, items, p.price, p.percentOff),
      referenceItemId: b.boughtItemIds[0] ?? items[0].listingId,
    });
  }
  return { offers, skipped };
}

export const BUNDLE_SKIP_LABELS: Record<BundleSkip, string> = {
  already_messaged: "messaged in the last 30 days",
  no_matching_items: "fewer than 2 live items like what they bought (with a floor or cost set)",
  floor_leaves_no_saving: "floors/costs leave less than 5% off",
  limit: "over this run's limit (next run)",
};
