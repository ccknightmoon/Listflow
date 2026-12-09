// Plan item 23: put the seller's Best Offer auto-accept on (or take it off)
// live Listflow listings that have Best Offer on (a saved floor). Sends ONLY
// ListingDetails.BestOfferAutoAcceptPrice; price, title, photos never sent.
// Time-boxed; returns `next` (offset) when more are left.
import type { SupabaseClient } from "@supabase/supabase-js";
import { autoAcceptFor } from "@/lib/offer-auto-accept";
import { logAppEvent } from "@/lib/app-events";

export const AUTO_ACCEPT_PAGE = 200;

export interface AutoAcceptBulkResult { done: number; skipped: number; failed: Array<{ listingId: string; error: string }>; next: number | null; rateLimited?: boolean }

export async function applyAutoAcceptBulk(deps: {
  db: SupabaseClient;
  userId: string;
  pct: number | null; // null = remove
  offset: number;
  revise: (listingId: string, value: number | null) => Promise<{ ok: boolean; error?: string }>;
  budgetMs?: number;
  now?: () => number;
}): Promise<AutoAcceptBulkResult> {
  const now = deps.now ?? Date.now;
  const start = now();
  const { data, error } = await deps.db.from("drafts").select("ebay_listing_id, suggested_price, best_offer_floor")
    .eq("user_id", deps.userId).not("ebay_listing_id", "is", null).not("best_offer_floor", "is", null).is("sold_at", null)
    .order("id").range(deps.offset, deps.offset + AUTO_ACCEPT_PAGE - 1);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{ ebay_listing_id: string; suggested_price: number | null; best_offer_floor: number | null }>;
  const out: AutoAcceptBulkResult = { done: 0, skipped: 0, failed: [], next: null };
  for (const [k, r] of rows.entries()) {
    if (deps.budgetMs && now() - start > deps.budgetMs) { out.next = deps.offset + k; break; }
    const value = deps.pct == null ? null : autoAcceptFor(r.suggested_price, r.best_offer_floor, deps.pct);
    if (deps.pct != null && value == null) { out.skipped++; continue; }
    const res = await deps.revise(r.ebay_listing_id, value).catch((e: Error) => ({ ok: false, error: e.message }));
    if (res.ok) out.done++;
    else {
      if (/call limit|rate limit|518|usage limit/i.test(res.error ?? "")) { out.rateLimited = true; out.next = deps.offset + k; break; }
      out.failed.push({ listingId: r.ebay_listing_id, error: res.error ?? "eBay refused it" });
    }
  }
  if (out.next == null && rows.length === AUTO_ACCEPT_PAGE) out.next = deps.offset + AUTO_ACCEPT_PAGE;
  if (out.done) {
    await logAppEvent(deps.db, deps.userId, { source: "server", level: "info", code: "automation.auto_accept_bulk", message: deps.pct == null ? `Removed Best Offer auto-accept from ${out.done} live listing${out.done === 1 ? "" : "s"}.` : `Set Best Offer auto-accept at ${deps.pct}% on ${out.done} live listing${out.done === 1 ? "" : "s"}.`, detail: { done: out.done, failed: out.failed.length } }).catch(() => false);
  }
  return out;
}
