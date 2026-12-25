// Server side of the one-time bulk Best Offer floor (bulk-floor.ts).
// Preview = Listflow's own rows (no eBay call). Apply = per item, re-read
// the row, recompute, ReviseFixedPriceItem with ONLY BestOfferDetails +
// MinimumBestOfferPrice (title/price/photos/quantity never sent), then save
// the floor on the row. Locked unless BULK_FLOOR_ENABLED=1 and the request
// says confirm: true. A rate-limit answer stops the run.
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAllRows } from "@/lib/db-pages";
import { BULK_FLOOR_MAX_PER_CALL, bulkFloorLive, planBulkFloors, type FloorCandidateRow, type FloorPlanItem } from "@/lib/bulk-floor";
import { describeTradingErrors, type TradingResult } from "@/lib/trading-listing";
import type { TradingItemInput } from "@/lib/trading-listing";
import { logAppEvent } from "@/lib/app-events";
import { isEbayRateLimit } from "@/lib/listing-refresh";

const COLS = "id, ebay_listing_id, title, custom_sku, suggested_price, best_offer_floor, cost_basis, sold_at";

export async function previewBulkFloors(db: SupabaseClient, userId: string, pct: number): Promise<{ items: FloorPlanItem[]; skipped: number }> {
  const { data } = await selectAllRows<FloorCandidateRow>(() => db.from("drafts").select(COLS).eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null).is("best_offer_floor", null), { maxRows: 20_000 });
  return planBulkFloors(data, pct);
}

export interface ApplyFloorsDeps {
  db: SupabaseClient;
  userId: string;
  pct: number;
  call: (c: "ReviseFixedPriceItem", item: TradingItemInput) => Promise<TradingResult>;
  env?: Record<string, string | undefined>;
  gapMs?: number;
  /**
   * Dec 4 hardening: the listing's price on eBay right now (GetItem). The row's
   * price can be stale (edits made in the eBay app reach Listflow later), and a
   * floor from a stale higher price could land above the real price. When set,
   * the floor is computed from the live price and ended/sold listings are skipped.
   */
  livePrice?: (listingId: string) => Promise<{ price: number | null; active: boolean } | null>;
  /** Stop starting new items after this many ms (Vercel's 60 s limit); the rest come back in `rest`. */
  budgetMs?: number;
  now?: () => number;
}

export interface ApplyFloorsResult {
  ok: boolean;
  locked?: boolean;
  rateLimited?: boolean;
  done: Array<{ id: string; floor: number }>;
  failed: Array<{ id: string; error: string }>;
  /** Ids not reached before the time budget ran out (send them again). */
  rest?: string[];
}

export async function applyBulkFloors(ids: unknown, confirm: unknown, deps: ApplyFloorsDeps): Promise<ApplyFloorsResult> {
  const out: ApplyFloorsResult = { ok: true, done: [], failed: [] };
  if (!bulkFloorLive(deps.env)) return { ...out, ok: false, locked: true };
  if (confirm !== true) return { ...out, ok: false };
  const list = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)))].slice(0, BULK_FLOOR_MAX_PER_CALL) : [];
  const now = deps.now ?? Date.now;
  const started = now();
  for (const [k, id] of list.entries()) {
    if (deps.budgetMs && now() - started > deps.budgetMs) { out.rest = list.slice(k); break; }
    const { data: row } = await deps.db.from("drafts").select(COLS).eq("user_id", deps.userId).eq("id", id).maybeSingle();
    let plan = planBulkFloors(row ? [row as FloorCandidateRow] : [], deps.pct).items[0];
    if (!plan) { out.failed.push({ id, error: "Not live, already has a lowest offer, or no price a lowest offer fits under." }); continue; }
    if (deps.livePrice) {
      const live = await deps.livePrice(plan.listingId).catch(() => null);
      if (!live) { out.failed.push({ id, error: "Couldn't read the listing from eBay — try again." }); continue; }
      if (!live.active) { out.failed.push({ id, error: "No longer live on eBay." }); continue; }
      if (live.price !== null && live.price !== plan.price) {
        plan = planBulkFloors([{ ...(row as FloorCandidateRow), suggested_price: live.price }], deps.pct).items[0];
        if (!plan) { out.failed.push({ id, error: "No lowest offer fits under the price on eBay." }); continue; }
      }
    }
    const r = await deps.call("ReviseFixedPriceItem", { itemId: plan.listingId, title: "", descriptionHtml: "", bestOffer: { enabled: true, autoDecline: plan.floor } });
    if (!r.ok && isEbayRateLimit(r.errors)) { out.rateLimited = true; out.ok = false; break; }
    if (!r.ok) { out.failed.push({ id, error: describeTradingErrors(r, "eBay didn't accept the lowest offer") }); continue; }
    await deps.db.from("drafts").update({ best_offer_floor: plan.floor }).eq("user_id", deps.userId).eq("id", id);
    out.done.push({ id, floor: plan.floor });
    if (deps.gapMs) await new Promise((res) => setTimeout(res, deps.gapMs));
  }
  if (out.done.length) {
    await logAppEvent(deps.db, deps.userId, { source: "server", level: "info", code: "automation.bulk_floor", message: `Added a ${deps.pct}% lowest offer to ${out.done.length} live listing${out.done.length === 1 ? "" : "s"}.`, detail: { count: out.done.length, failed: out.failed.length } }).catch(() => false);
  }
  return out;
}
