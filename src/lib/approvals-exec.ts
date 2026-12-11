// The real "do it" step for approved proposal items: the same runners the
// automatic run uses, limited to the approved items and re-checked against
// eBay first (anything that changed since is "stale", never sent).
import { runAging } from "@/lib/aging-server";
import { runAutoOffers } from "@/lib/auto-offers-server";
import { runSmartRelist } from "@/lib/smart-relist-server";
import { leaveFeedbackForAwaiting } from "@/lib/feedback-server";
import { parseSpeedSettings } from "@/lib/speed-settings";
import type { Executor, ExecResult } from "@/lib/approvals-server";
import { executeRound4 } from "@/lib/advisor-round4-server";

const n = (v: unknown) => (typeof v === "number" ? v : Number(v));
const opt = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export const executeApproved: Executor = async (kind, items, { db, userId, connection, deadline }) => {
  // Advisor round 4: always-ask kinds have their own steps.
  if (kind === "list_drafts" || kind === "cover_photos" || kind === "last_chance") return executeRound4(kind, items, { db, userId, connection, deadline });
  const byListing = new Map(items.filter((i) => i.ebay_listing_id).map((i) => [String(i.ebay_listing_id), i.id]));
  const out: ExecResult = { done: [], failed: [], stale: [] };
  const map = (ids: string[] | undefined, into: string[]) => { for (const l of ids ?? []) { const id = byListing.get(l); if (id) into.push(id); } };
  const mapFailed = (f: Array<{ listingId: string; error: string }> | undefined) => { for (const x of f ?? []) { const id = byListing.get(x.listingId); if (id) out.failed.push({ id, error: x.error }); } };

  if (kind === "price_drops") {
    const only = new Map(items.filter((i) => i.ebay_listing_id).map((i) => [String(i.ebay_listing_id), { from: n(i.action.from), to: n(i.action.to), send: opt(i.action.sendTo) }]));
    const r = await runAging({ db, logDb: db, connection }, userId, { send: true, parts: { drops: true, promo: false }, only, deadline });
    map(r.doneIds, out.done); mapFailed(r.failedIds); map(r.staleIds, out.stale);
    out.reason = r.reason;
    return out;
  }
  if (kind === "promoted") {
    const r = await runAging({ db, logDb: db, connection }, userId, { send: true, parts: { drops: false, promo: true }, promoOnly: [...byListing.keys()], deadline });
    map(r.promotedIds, out.done);
    out.reason = r.reason;
    return out;
  }
  if (kind === "watcher_offers") {
    const only = new Map(items.filter((i) => i.ebay_listing_id).map((i) => [String(i.ebay_listing_id), { price: n(i.action.price), offerPrice: n(i.action.offerPrice), sendPercent: opt(i.action.sendPercent) }]));
    const r = await runAutoOffers({ db, logDb: db, connection }, userId, { send: true, only, deadline });
    map(r.sentIds, out.done); mapFailed(r.failedIds); map(r.staleIds, out.stale);
    out.reason = r.reason;
    return out;
  }
  if (kind === "smart_relist") {
    const r = await runSmartRelist({ db, connection }, userId, { send: true, only: [...byListing.keys()], deadline });
    const touched = new Set<string>();
    for (const x of r.results ?? []) {
      touched.add(x.listingId);
      const id = byListing.get(x.listingId);
      if (!id) continue;
      if (x.newListingId) out.done.push(id); else out.failed.push({ id, error: x.error ?? "failed" });
    }
    if (!r.reason) for (const [l, id] of byListing) if (!touched.has(l)) out.stale.push(id);
    out.reason = r.reason;
    return out;
  }
  // buyer_feedback: items carry the eBay order line id in action.orderLineItemId.
  const { data } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  const s = parseSpeedSettings((data as { speed_settings?: unknown } | null)?.speed_settings ?? null);
  const ids = new Map(items.map((i) => [String(i.action.orderLineItemId ?? ""), i.id]));
  const r = await leaveFeedbackForAwaiting(s.buyerFeedbackText, items.length, { only: new Set(ids.keys()), budgetMs: Math.max(5_000, deadline - Date.now()) });
  if (r.error) return { ...out, reason: r.error };
  const failed = new Set(r.failedIds);
  for (const [line, id] of ids) {
    if (failed.has(line)) out.failed.push({ id, error: "eBay didn't take the feedback." });
    else out.done.push(id);
  }
  return out;
};
