// Saves the seller's own sales to own_sale_history every hour (Jan 1, 2027),
// so price and offer advice rests on what buyers really paid, past eBay's
// 90-day window. Runs in the hourly eBay sync, inside the seller's eBay
// context. Read-only on eBay.
//  - Once: the last two years (getOrders' limit), a few pages per run.
//  - Every run: orders changed since the last run, so a later refund or
//    cancellation takes that sale out of the advice.
// The place it left off only moves after the rows are saved, so a failed
// run is simply read again next hour.
import type { SupabaseClient } from "@supabase/supabase-js";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { getEbayContext } from "@/lib/ebay-request-context";
import { normalizeOrderId } from "@/lib/finance-match";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import type { SalesFeed } from "@/lib/sales-feed";
import { ensureSettingsRow } from "@/lib/settings-row";
import { logAppEvent } from "@/lib/app-events";
import { clearCompSalesCache, refundedOrders } from "@/lib/offer-comps-server";
import { historyRow, parseHistoryState, saleKey, soldLinesFromOrder, type HistoryRow, type SaleHistoryState, type SoldDraft, type SoldLine } from "@/lib/sale-history";

const DAY_MS = 86_400_000;
const PAGE = 200;
/** getOrders refuses dates over two years back; the margin lets a slow backfill finish. */
export const BACKFILL_DAYS = 720;
/** Re-read a little of the last window: eBay's own updates can land late. */
const OVERLAP_MS = 2 * 3_600_000;
/** Away longer than this (disconnected): read everything again. */
const MAX_GAP_DAYS = 80;
const WARN_EVERY_MS = DAY_MS;
const FEED_EVERY_MS = 20 * 3_600_000;

export type OrdersRequest = (method: string, path: string, body?: object, headers?: Record<string, string>) => Promise<{ status: number; data: Record<string, unknown> }>;

export interface SaveResult { saved: number; backfilled: boolean; skipped?: string; error?: string }

function ordersPath(filter: string, offset: number): string {
  return `/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=${PAGE}&offset=${offset}`;
}

async function readPage(request: OrdersRequest, filter: string, offset: number): Promise<{ lines: SoldLine[]; last: boolean }> {
  const { status, data } = await request("GET", ordersPath(filter, offset), undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" });
  if (status !== 200) throw new Error(`eBay orders answered ${status}`);
  const orders = Array.isArray(data.orders) ? data.orders : [];
  return { lines: orders.flatMap(soldLinesFromOrder), last: orders.length < PAGE || offset + PAGE >= Number(data.total) };
}

/** The Sales page's feed as sold lines (for sellers without the orders permission). */
export function soldLinesFromFeed(feed: Pick<SalesFeed, "sales" | "ledger">): SoldLine[] {
  const byOrder = new Map<string, number>();
  for (const s of feed.sales) { const id = normalizeOrderId(s.orderId); if (id) byOrder.set(id, (byOrder.get(id) ?? 0) + s.itemTotal); }
  const back = refundedOrders(feed.ledger, byOrder);
  return feed.sales.map((s) => {
    const orderId = normalizeOrderId(s.orderId) ?? "";
    return {
      key: orderId ? saleKey(orderId, s.listingId) : s.key, listingId: s.listingId, orderId, title: s.title,
      price: Math.round((s.itemTotal / Math.max(1, s.qty)) * 100) / 100, qty: s.qty || 1, soldAt: s.soldAt, refunded: back.has(orderId), soldFormat: null,
    };
  });
}

async function saveLines(db: SupabaseClient, userId: string, lines: SoldLine[], now: number): Promise<number> {
  // One order can come back twice when a page shifts: the newest copy wins.
  const unique = [...new Map(lines.map((l) => [l.key, l])).values()];
  for (let i = 0; i < unique.length; i += 100) {
    const part = unique.slice(i, i + 100);
    const [drafts, before] = await Promise.all([
      db.from("drafts").select("ebay_listing_id, brand, item_type, size, condition, lot_items, thumbnail_url, ebay_listed_at, suggested_price, sold_at").eq("user_id", userId).in("ebay_listing_id", [...new Set(part.map((l) => l.listingId))]),
      db.from("own_sale_history").select("*").eq("user_id", userId).in("sale_key", part.map((l) => l.key)),
    ]);
    if (drafts.error) throw new Error(drafts.error.message);
    if (before.error) throw new Error(before.error.message);
    const draftOf = new Map((drafts.data as Array<SoldDraft & { ebay_listing_id: string }>).map((d) => [String(d.ebay_listing_id), d]));
    const rowOf = new Map((before.data as HistoryRow[]).map((r) => [r.sale_key, r]));
    const { error } = await db.from("own_sale_history").upsert(part.map((l) => historyRow(userId, l, draftOf.get(l.listingId), rowOf.get(l.key), now)), { onConflict: "user_id,sale_key" });
    if (error) throw new Error(error.message);
  }
  return unique.length;
}

export async function saveSaleHistory(
  db: SupabaseClient,
  userId: string,
  grantedScopes: string | null | undefined,
  opts: { now?: number; budgetMs?: number; request?: OrdersRequest; feed?: () => Promise<SalesFeed | { error: string }>; clock?: () => number } = {},
): Promise<SaveResult> {
  const now = opts.now ?? Date.now();
  const clock = opts.clock ?? Date.now;
  const end = clock() + (opts.budgetMs ?? 12_000);
  const request = opts.request ?? inventoryRequest;
  const nowIso = new Date(now).toISOString();
  const row = await db.from("app_settings").select("sale_history_state").eq("user_id", userId).maybeSingle();
  if (row.error) return { saved: 0, backfilled: false, skipped: "migration 082 not applied" };
  if (!row.data) await ensureSettingsRow(db, userId);
  let state = parseHistoryState(row.data?.sale_history_state);
  const keep = async (next: SaleHistoryState) => {
    const { error } = await db.from("app_settings").update({ sale_history_state: next }).eq("user_id", userId);
    if (error) throw new Error(error.message);
    state = next;
  };

  let saved = 0, backfilled = false;
  try {
    if (!hasScope(grantedScopes, EBAY_EXTRA_SCOPES.fulfillment)) {
      // No orders permission: once a day, the 90 days the Sales page can read.
      if (state.savedTo && now - Date.parse(state.savedTo) < FEED_EVERY_MS) return { saved: 0, backfilled: false, skipped: "saved today" };
      const feed = await (opts.feed ?? (() => loadSalesFeed(db as never, userId, getEbayContext())))();
      if ("error" in feed) throw new Error(feed.error);
      saved = await saveLines(db, userId, soldLinesFromFeed(feed), now);
      await keep({ savedTo: nowIso }); // no backfill: it runs once the permission is there
      if (saved) clearCompSalesCache(userId);
      return { saved, backfilled: false };
    }
    const gapTooLong = state.savedTo && now - Date.parse(state.savedTo) > MAX_GAP_DAYS * DAY_MS;
    const tooOld = state.backfill && !state.backfill.done && now - Date.parse(state.backfill.from) > 729 * DAY_MS;
    if (!state.backfill || !state.savedTo || gapTooLong || tooOld) {
      await keep({ ...state, savedTo: nowIso, backfill: { from: new Date(now - BACKFILL_DAYS * DAY_MS).toISOString(), to: nowIso, offset: 0 } });
    }

    // New and changed orders first: they matter most.
    const since = new Date(Date.parse(state.savedTo!) - OVERLAP_MS).toISOString();
    for (let offset = 0; ; offset += PAGE) {
      const page = await readPage(request, `lastmodifieddate:[${since}..${nowIso}]`, offset);
      saved += await saveLines(db, userId, page.lines, now);
      if (page.last) { await keep({ ...state, savedTo: nowIso }); break; }
      if (clock() > end) break; // same window again next hour
    }

    while (!state.backfill!.done && clock() < end) {
      const b = state.backfill!;
      const page = await readPage(request, `creationdate:[${b.from}..${b.to}]`, b.offset);
      saved += await saveLines(db, userId, page.lines, now);
      await keep({ ...state, backfill: { ...b, offset: b.offset + PAGE, ...(page.last ? { done: true } : {}) } });
      backfilled = page.last;
    }
    if (saved) clearCompSalesCache(userId);
    if (backfilled) {
      const { count } = await db.from("own_sale_history").select("sale_key", { count: "exact", head: true }).eq("user_id", userId);
      const first = await db.from("own_sale_history").select("sold_at").eq("user_id", userId).order("sold_at", { ascending: true }).limit(1);
      await logAppEvent(db, userId, { source: "cron", level: "info", code: "sales.history_ready", message: `Saved your ${count ?? 0} past sales${first.data?.[0] ? `, back to ${String(first.data[0].sold_at).slice(0, 10)}` : ""}. New ones are added every hour.` });
    }
    return { saved, backfilled };
  } catch (e) {
    const error = (e as Error).message;
    if (!state.warnedAt || now - Date.parse(state.warnedAt) > WARN_EVERY_MS) {
      await logAppEvent(db, userId, { source: "cron", level: "warning", code: "sales.history_failed", message: "Couldn't save your latest sales. Trying again in an hour.", detail: { error } });
      await keep({ ...state, warnedAt: nowIso }).catch(() => {});
    }
    return { saved, backfilled: false, error };
  }
}
