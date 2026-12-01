// The seller's own sales as OwnSale rows (real sold prices from the cached
// Sales feed, last ~90 days) plus older sales Listflow saw (drafts.sold_at,
// price = the listing price, marked approximate). Shared by the price
// history panel, the pricing coach, the weekly summary and sourcing tips.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { selectAllRows } from "@/lib/db-pages";
import type { OwnSale } from "@/lib/own-sales-pricing";

export type OwnSaleX = OwnSale & { approx?: boolean; category?: string | null };

export async function loadOwnSales(db: SupabaseClient, userId: string, connection: EbayConnectionContext, opts: { includeOlder?: boolean } = {}): Promise<{ sales: OwnSaleX[]; feedStart: string | null; error?: string }> {
  const feed = await loadSalesFeed(db, userId, connection).catch((e: Error) => ({ error: e.message }));
  const feedSales = "error" in feed ? [] : feed.sales;
  const ids = [...new Set(feedSales.map((s) => s.listingId).filter(Boolean))];
  const attrs = new Map<string, { brand: string | null; item_type: string | null; size: string | null }>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("drafts").select("ebay_listing_id, brand, item_type, size").eq("user_id", userId).in("ebay_listing_id", ids.slice(i, i + 200));
    for (const d of data ?? []) attrs.set(String(d.ebay_listing_id), d as never);
  }
  const sales: OwnSaleX[] = feedSales.map((s) => {
    const a = attrs.get(s.listingId);
    return {
      listingId: s.listingId, title: s.title, price: s.qty > 0 ? s.itemTotal / s.qty : s.itemTotal, soldAt: s.soldAt, listedAt: s.listedAt,
      brand: a?.brand ?? null, itemType: a?.item_type ?? (s as { itemType?: string | null }).itemType ?? null, size: a?.size ?? null,
      category: (s as { ebayCategory?: string | null }).ebayCategory ?? null,
    };
  });
  const feedStart = "error" in feed ? null : feed.feedStart;
  if (opts.includeOlder) {
    const cutoff = feedStart ?? new Date().toISOString();
    const { data } = await selectAllRows<Record<string, unknown>>(() => db.from("drafts").select("ebay_listing_id, title, brand, item_type, size, suggested_price, sold_at, ebay_listed_at").eq("user_id", userId).not("sold_at", "is", null).lt("sold_at", cutoff), { maxRows: 20_000 });
    for (const d of data) {
      const p = Number(d.suggested_price);
      if (!Number.isFinite(p) || p <= 0) continue;
      sales.push({ listingId: String(d.ebay_listing_id ?? ""), title: String(d.title ?? ""), price: p, soldAt: String(d.sold_at), listedAt: (d.ebay_listed_at as string) ?? null, brand: (d.brand as string) ?? null, itemType: (d.item_type as string) ?? null, size: (d.size as string) ?? null, approx: true, category: null });
    }
  }
  return { sales, feedStart, ...("error" in feed ? { error: feed.error } : {}) };
}
