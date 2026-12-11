// Undo a price-drop request Listflow carried out (server side). Puts each
// item back to its price before the drop with the normal eBay price call,
// only when the live price is still exactly what Listflow set; sold, ended
// and re-priced items are left alone. The drop stays in the price-drop
// history, so the morning plan doesn't lower an undone item again for at
// least 2 weeks (the ladder's step gap).
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, invalidateListings, isListTypeError, toListing } from "@/lib/ebay-listings";
import { keepAutoAcceptShare, reviseListingPrice } from "@/lib/ebay-price";
import type { ProposalKind } from "@/lib/approvals";
import { planUndoItems, undoCandidates, undoSummary, undoable, type UndoItemRow, type UndoSkip } from "@/lib/approvals-undo";

export interface UndoDeps {
  active: () => Promise<Array<{ listingId: string; price: number | null }> | null>;
  revise: (listingId: string, price: number, sku: string | null) => Promise<{ ok: boolean; error?: string }>;
  afterRaise?: (listingId: string, oldPrice: number, newPrice: number) => Promise<unknown>;
}

const realDeps: UndoDeps = {
  async active() {
    const r = await fetchAllOfListType("ActiveList", { force: true }).catch(() => null);
    if (!r || isListTypeError(r)) return null;
    return r.items.map((x) => { const l = toListing(x, "active"); return { listingId: l.listingId, price: l.price }; });
  },
  revise: (id, price, sku) => reviseListingPrice(id, price, sku),
  afterRaise: (id, oldP, newP) => keepAutoAcceptShare(id, oldP, newP),
};

export interface UndoResult { error?: string; total: number; done: number; failed: number; skipped: Array<{ id: string; reason: UndoSkip }>; message: string }

export async function undoProposal(db: SupabaseClient, userId: string, proposalId: string, itemIds: string[] | "all", connection: EbayConnectionContext, deps: UndoDeps = realDeps, now = Date.now()): Promise<UndoResult> {
  const fail = (error: string): UndoResult => ({ error, total: 0, done: 0, failed: 0, skipped: [], message: error });
  const { data: p } = await db.from("automation_proposals").select("id, kind, status").eq("id", proposalId).eq("user_id", userId).maybeSingle();
  if (!p) return fail("This change isn't there anymore.");
  if (!undoable(p.kind as ProposalKind)) return fail("This kind of change can't be undone here.");
  if (p.status !== "done" && p.status !== "auto_done" && p.status !== "open") return fail("Nothing here was changed on eBay.");
  // One undo at a time per request (double taps, two devices).
  const bucket = new Date(Math.floor(now / 90_000) * 90_000).toISOString();
  const { data: claimed, error: claimErr } = await db.rpc("claim_automation_part", { p_user: userId, p_part: `undo:${proposalId}`, p_date: bucket });
  if (!claimErr && claimed === false) return fail("Already putting these back. Give it a minute.");

  let q = db.from("automation_proposal_items").select("id, ebay_listing_id, draft_id, title, action, exec_status, executed_at").eq("proposal_id", proposalId).eq("user_id", userId);
  if (itemIds !== "all") q = q.in("id", itemIds.slice(0, 500));
  const { data: rows } = await q.limit(2000);
  const cands = undoCandidates((rows ?? []) as UndoItemRow[], now);
  if (!cands.length) return fail("Nothing left to put back (already undone, or more than 7 days ago).");

  return ebayContext.run(connection, async () => {
    const active = await deps.active();
    if (!active) return fail("Couldn't read your live listings from eBay. Nothing changed; try again.");
    const live = new Map<string, number>();
    for (const a of active) if (a.price != null && Number.isFinite(a.price)) live.set(a.listingId, a.price);
    const plan = planUndoItems(cands, live);
    // SKUs for listings made by Listflow (the inventory-model fallback needs them).
    const skus = new Map<string, string>();
    const draftIds = plan.restore.map((r) => r.draft_id).filter((x): x is string => !!x);
    for (let i = 0; i < draftIds.length; i += 200) {
      const { data } = await db.from("drafts").select("id, custom_sku").eq("user_id", userId).in("id", draftIds.slice(i, i + 200));
      for (const d of data ?? []) if (d.custom_sku) skus.set(String(d.id), String(d.custom_sku));
    }
    let done = 0, failed = 0;
    const at = new Date(now).toISOString();
    for (const it of plan.restore) {
      const r = await deps.revise(String(it.ebay_listing_id), it.from, it.draft_id ? skus.get(it.draft_id) ?? null : null).catch((e: Error) => ({ ok: false, error: e.message }));
      if (r.ok) {
        done++;
        await deps.afterRaise?.(String(it.ebay_listing_id), it.to, it.from)?.catch?.(() => null);
        await db.from("automation_proposal_items").update({ action: { ...it.action, undoneAt: at, undoneFrom: it.to } }).eq("id", it.id).eq("user_id", userId);
        if (it.draft_id) await db.from("drafts").update({ suggested_price: it.from }).eq("id", it.draft_id).eq("user_id", userId);
      } else {
        failed++;
        await db.from("automation_proposal_items").update({ action: { ...it.action, undoError: (r.error ?? "eBay didn't take the price.").slice(0, 300) } }).eq("id", it.id).eq("user_id", userId);
      }
    }
    // Items that can't come back are marked so the row stops offering them.
    for (const s of plan.skipped) {
      const row = cands.find((c) => c.id === s.id);
      if (row) await db.from("automation_proposal_items").update({ action: { ...row.action, undoneAt: at, undoSkipped: s.reason } }).eq("id", s.id).eq("user_id", userId);
    }
    if (done) invalidateListings(userId);
    return { total: cands.length, done, failed, skipped: plan.skipped, message: undoSummary(cands.length, done, plan.skipped, failed) };
  });
}
