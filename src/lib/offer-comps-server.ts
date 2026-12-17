// Offer advisor (Dec 17, 2026): the seller's own past sales as CompSale rows.
//  - Last ~90 days: real sold prices from the cached Sales feed (no extra
//    eBay calls when it's warm), refunds marked from eBay Finances.
//  - Older (up to 12 months): own_sale_history (migration 077), which this
//    module fills from the feed so history outlives eBay's 90-day window.
//  - Older Listflow items with only drafts.sold_at: listing price, marked
//    approximate (only ever used for "same item").
// Own data only (eBay API License §9.5). Every step fails open.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { normalizeOrderId } from "@/lib/finance-match";
import { selectAllRows } from "@/lib/db-pages";
import { WINDOW_DAYS, type CompSale } from "@/lib/offer-comps";

const DAY_MS = 86_400_000;
const CACHE_MS = 10 * 60_000;
const SAVE_EVERY_MS = 30 * 60_000;
const cache = new Map<string, { at: number; sales: CompSale[] }>();
const lastSaved = new Map<string, number>();

interface DraftAttrs { brand: string | null; item_type: string | null; size: string | null; condition: string | null; lot_items: unknown; thumbnail_url: string | null }

/** Order ids refunded for at least half of what the buyer paid for items (a return, not a shipping fix). */
export function refundedOrders(ledger: Array<{ type: string; orderId: string | null; amountCents: number }>, itemTotalByOrder: Map<string, number>): Set<string> {
  const refunded = new Map<string, number>();
  for (const t of ledger) {
    if (t.type !== "REFUND") continue;
    const id = normalizeOrderId(t.orderId);
    if (id) refunded.set(id, (refunded.get(id) ?? 0) + Math.abs(t.amountCents) / 100);
  }
  const out = new Set<string>();
  for (const [id, amt] of refunded) {
    const total = itemTotalByOrder.get(id);
    if (total == null || amt >= total * 0.5) out.add(id);
  }
  return out;
}

export async function loadCompSales(db: SupabaseClient, userId: string, connection: EbayConnectionContext, now = Date.now()): Promise<CompSale[]> {
  const hit = cache.get(userId);
  if (hit && now - hit.at < CACHE_MS) return hit.sales;

  const feed = await loadSalesFeed(db as never, userId, connection).catch(() => null);
  const feedSales = feed && !("error" in feed) ? feed.sales : [];
  const feedStart = feed && !("error" in feed) ? Date.parse(feed.feedStart) : now - 90 * DAY_MS;

  const ids = [...new Set(feedSales.map((s) => s.listingId).filter(Boolean))];
  const attrs = new Map<string, DraftAttrs>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("drafts").select("ebay_listing_id, brand, item_type, size, condition, lot_items, thumbnail_url").eq("user_id", userId).in("ebay_listing_id", ids.slice(i, i + 200));
    for (const d of (data ?? []) as Array<DraftAttrs & { ebay_listing_id: string }>) attrs.set(String(d.ebay_listing_id), d);
  }
  const byOrder = new Map<string, number>();
  for (const s of feedSales) { const id = normalizeOrderId(s.orderId); if (id) byOrder.set(id, (byOrder.get(id) ?? 0) + s.itemTotal); }
  const refunds = feed && !("error" in feed) ? refundedOrders(feed.ledger, byOrder) : new Set<string>();

  const recent: Array<CompSale & { key: string; orderId: string | null; qty: number }> = feedSales.map((s) => {
    const a = attrs.get(s.listingId);
    const oid = normalizeOrderId(s.orderId);
    return {
      key: s.key, orderId: oid, qty: s.qty,
      listingId: s.listingId, title: s.title, price: s.qty > 0 ? s.itemTotal / s.qty : s.itemTotal, soldAt: s.soldAt,
      brand: a?.brand ?? null, itemType: a?.item_type ?? s.itemType ?? null, size: a?.size ?? null, condition: a?.condition ?? null,
      refunded: oid != null && refunds.has(oid), isLot: Array.isArray(a?.lot_items) && (a!.lot_items as unknown[]).length > 0,
      thumbnail: s.thumbnail ?? a?.thumbnail_url ?? null,
    };
  });

  // Keep them past eBay's 90 days (best effort; table may not exist yet).
  if (recent.length && now - (lastSaved.get(userId) ?? 0) > SAVE_EVERY_MS) {
    lastSaved.set(userId, now);
    const rows = recent.map((s) => ({
      user_id: userId, sale_key: s.key, listing_id: s.listingId || null, order_id: s.orderId, title: s.title, brand: s.brand, item_type: s.itemType, size: s.size,
      condition: s.condition, price: Math.round(s.price * 100) / 100, qty: s.qty || 1, sold_at: s.soldAt, refunded: !!s.refunded, is_lot: !!s.isLot, thumbnail: s.thumbnail, updated_at: new Date(now).toISOString(),
    }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await db.from("own_sale_history").upsert(rows.slice(i, i + 200), { onConflict: "user_id,sale_key" });
      if (error) break;
    }
  }

  const sales: CompSale[] = recent.map((s) => ({ listingId: s.listingId, title: s.title, price: s.price, soldAt: s.soldAt, brand: s.brand, itemType: s.itemType, size: s.size, condition: s.condition, refunded: s.refunded, isLot: s.isLot, thumbnail: s.thumbnail }));
  const seen = new Set(recent.map((s) => s.listingId).filter(Boolean));

  sales.push(...await loadStoredCompSales(db, userId, { before: feedStart, seen, now }));

  cache.set(userId, { at: now, sales });
  return sales;
}

/** Forget a seller's cached sales (tests / after a refresh). */
export function clearCompSalesCache(userId?: string) {
  if (userId) cache.delete(userId); else cache.clear();
}

/**
 * Past sales already saved in Listflow, with NO eBay calls: own_sale_history
 * (real prices) and older drafts.sold_at rows (listing price, approximate).
 * Used alone by the hourly offer alert, and for the part before the feed.
 */
export async function loadStoredCompSales(db: SupabaseClient, userId: string, opts: { before?: number; seen?: Set<string>; now?: number } = {}): Promise<CompSale[]> {
  const now = opts.now ?? Date.now();
  const seen = opts.seen ?? new Set<string>();
  const since = new Date(now - WINDOW_DAYS * DAY_MS).toISOString();
  const before = new Date(opts.before ?? now + DAY_MS).toISOString();
  const sales: CompSale[] = [];
  const hist = await db.from("own_sale_history").select("listing_id, title, brand, item_type, size, condition, price, sold_at, refunded, is_lot, thumbnail").eq("user_id", userId).gte("sold_at", since).lt("sold_at", before).limit(5000);
  if (!hist.error) {
    for (const r of hist.data ?? []) {
      const lid = String(r.listing_id ?? "");
      if (lid && seen.has(lid)) continue;
      if (lid) seen.add(lid);
      sales.push({ listingId: lid, title: String(r.title ?? ""), price: Number(r.price), soldAt: String(r.sold_at), brand: r.brand ?? null, itemType: r.item_type ?? null, size: r.size ?? null, condition: r.condition ?? null, refunded: !!r.refunded, isLot: !!r.is_lot, thumbnail: r.thumbnail ?? null });
    }
  }

  const older = await selectAllRows<Record<string, unknown>>(() => db.from("drafts").select("ebay_listing_id, title, brand, item_type, size, condition, suggested_price, sold_at, lot_items, thumbnail_url").eq("user_id", userId).not("sold_at", "is", null).gte("sold_at", since).lt("sold_at", before), { maxRows: 5000 }).catch(() => ({ data: [] as Record<string, unknown>[] }));
  for (const d of older.data) {
    const lid = String(d.ebay_listing_id ?? "");
    const p = Number(d.suggested_price);
    if ((lid && seen.has(lid)) || !(p > 0)) continue;
    sales.push({ listingId: lid, title: String(d.title ?? ""), price: p, soldAt: String(d.sold_at), brand: (d.brand as string) ?? null, itemType: (d.item_type as string) ?? null, size: (d.size as string) ?? null, condition: (d.condition as string) ?? null, approx: true, isLot: Array.isArray(d.lot_items) && (d.lot_items as unknown[]).length > 0, thumbnail: (d.thumbnail_url as string) ?? null });
  }

  return sales;
}
