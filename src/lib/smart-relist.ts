// Smart relisting (release/v3): listings live 60+ days (setting) with no sale
// are ended and relisted as fresh listings (eBay's relist keeps the title,
// photos, specifics, price, Best Offer floor and policies; only the item
// number and start date change). OFF by default: the seller's setting AND
// env SMART_RELIST_ENABLED=1. Preview is always read-only.
//
// Safety: the price is never changed (the relist copies it), items priced
// under their own floor or cost are skipped (fix those first), items with
// watchers (≥ setting) or pending offers are skipped (relisting loses them),
// each item at most once per `minDays`, at most `maxPerRun` per run.
import type { SmartRelistSettings } from "@/lib/v3-settings";

export interface RelistItem {
  listingId: string;
  title: string;
  price: number | null;
  listedAt: string | null;
  watchCount: number | null;
  floor: number | null;
  cost: number | null;
  draftId: string | null;
  hasPendingOffer?: boolean;
  quantitySold?: number | null;
}

export type RelistSkip = "too_new" | "watchers" | "offer_pending" | "recently_relisted" | "no_price" | "below_floor_or_cost" | "has_sales" | "limit";

export interface RelistPlan {
  relist: Array<RelistItem & { ageDays: number }>;
  skipped: Array<{ listingId: string; title: string; reason: RelistSkip }>;
}

export const RELIST_SKIP_LABELS: Record<RelistSkip, string> = {
  too_new: "not old enough yet",
  watchers: "has watchers, or eBay didn't say (relisting would lose them)",
  offer_pending: "has a pending offer",
  recently_relisted: "relisted recently",
  no_price: "no price",
  below_floor_or_cost: "priced under its lowest offer or cost — fix the price first",
  has_sales: "has sold before (multi-quantity)",
  limit: "over this run's limit (next run)",
};

const DAY = 86_400_000;

/** lastRelist: draftId or listingId -> when Listflow last relisted it. */
export function planRelists(s: SmartRelistSettings, items: RelistItem[], lastRelist: Map<string, number>, now: number): RelistPlan {
  const relist: RelistPlan["relist"] = [];
  const skipped: RelistPlan["skipped"] = [];
  const skip = (i: RelistItem, reason: RelistSkip) => skipped.push({ listingId: i.listingId, title: i.title, reason });
  const sorted = [...items].sort((a, b) => Date.parse(a.listedAt ?? "") - Date.parse(b.listedAt ?? "")); // oldest first
  for (const i of sorted) {
    const listed = Date.parse(i.listedAt ?? "");
    const age = Number.isFinite(listed) ? Math.floor((now - listed) / DAY) : null;
    if (age === null || age < s.minDays) { skip(i, "too_new"); continue; }
    if (!i.price || i.price <= 0) { skip(i, "no_price"); continue; }
    if ((i.floor != null && i.price < i.floor) || (i.cost != null && i.price < i.cost)) { skip(i, "below_floor_or_cost"); continue; }
    // Unknown watchers (eBay didn't say) count as "has watchers": relisting would lose them.
    if (i.watchCount == null || i.watchCount >= s.skipWatchersAtOrAbove) { skip(i, "watchers"); continue; }
    if (i.hasPendingOffer) { skip(i, "offer_pending"); continue; }
    if ((i.quantitySold ?? 0) > 0) { skip(i, "has_sales"); continue; }
    const last = lastRelist.get(i.draftId ?? i.listingId) ?? lastRelist.get(i.listingId);
    if (last !== undefined && now - last < s.minDays * DAY) { skip(i, "recently_relisted"); continue; }
    if (relist.length >= s.maxPerRun) { skip(i, "limit"); continue; }
    relist.push({ ...i, ageDays: age });
  }
  return { relist, skipped };
}
