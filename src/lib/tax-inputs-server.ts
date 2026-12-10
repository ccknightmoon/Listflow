// Sold items + cost for a period: drafts stamped sold_at (Listflow items AND
// eBay-app imports; cost stays blank unless the seller entered one) plus the
// ~90-day Sales feed (sales Listflow never saw). Shared by the Taxes export
// and Business → Store profit.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import type { SoldItemCost } from "@/lib/tax-export";

export type SoldWithDraft = SoldItemCost & { draftId?: string | null; imported?: boolean };

export async function loadSoldItems(db: SupabaseClient, userId: string, connection: EbayConnectionContext, period: { start: number; end: number }): Promise<SoldWithDraft[]> {
  const sold = new Map<string, SoldWithDraft>();
  // sold_elsewhere_* come with migration 065; fall back without them.
  const query = (c: string) => db.from("drafts").select(c).eq("user_id", userId)
    .gte("sold_at", new Date(period.start).toISOString())
    .lt("sold_at", new Date(period.end).toISOString())
    .limit(20000);
  const base = "id, ebay_listing_id, title, sold_at, cost_basis, imported_from_ebay_at";
  let res = await query(`${base}, sold_elsewhere_platform, sold_elsewhere_price`);
  if (res.error) res = await query(base);
  const { data: stamped, error } = res;
  if (!error) for (const d of (stamped ?? []) as unknown as Array<Record<string, unknown>>) {
    const place = typeof d.sold_elsewhere_platform === "string" && d.sold_elsewhere_platform ? d.sold_elsewhere_platform : null;
    sold.set(String(d.ebay_listing_id), {
      listingId: String(d.ebay_listing_id), title: (d.title as string) ?? "", soldAt: d.sold_at as string,
      cost: d.cost_basis == null ? null : Number(d.cost_basis), draftId: d.id as string, imported: !!d.imported_from_ebay_at,
      elsewherePlace: place, elsewherePrice: place && d.sold_elsewhere_price != null ? Number(d.sold_elsewhere_price) : null,
    });
  }
  const feed = await loadSalesFeed(db, userId, connection).catch(() => null);
  if (feed && !("error" in feed)) for (const s of feed.sales) {
    if (sold.has(s.listingId)) continue;
    const t = Date.parse(s.soldAt);
    if (t < period.start || t >= period.end) continue;
    sold.set(s.listingId, { listingId: s.listingId, title: s.title, soldAt: s.soldAt, cost: s.costBasis, draftId: null });
  }
  return [...sold.values()];
}
