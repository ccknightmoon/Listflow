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
import { removeAds } from "@/lib/ebay-marketing";
import { endItemByListingId, relistItemByListingId } from "@/lib/ebay-inventory";
import { getLiveItem } from "@/lib/ebay-item";
import { saveListingLink } from "@/lib/listing-link";
import type { ProposalKind } from "@/lib/approvals";
import { auctionUndoSkip, planUndoItems, takeDownSkip, undoCandidates, undoSummary, undoable, type UndoItemRow, type UndoSkip } from "@/lib/approvals-undo";

export interface UndoDeps {
  active: () => Promise<Array<{ listingId: string; price: number | null }> | null>;
  revise: (listingId: string, price: number, sku: string | null) => Promise<{ ok: boolean; error?: string }>;
  afterRaise?: (listingId: string, oldPrice: number, newPrice: number) => Promise<unknown>;
  removeAds?: (campaignId: string, listingIds: string[]) => Promise<{ removed: string[]; failed: Array<{ listingId: string; error: string }>; error?: string }>;
  getItem?: (id: string) => Promise<{ status: string; quantitySold: number; bidCount?: number } | null>;
  endItem?: (id: string) => Promise<{ success: boolean; error?: string }>;
  relist?: (id: string) => Promise<{ success: boolean; newItemId?: string; error?: string }>;
}

const realDeps: UndoDeps = {
  async active() {
    const r = await fetchAllOfListType("ActiveList", { force: true }).catch(() => null);
    if (!r || isListTypeError(r)) return null;
    return r.items.map((x) => { const l = toListing(x, "active"); return { listingId: l.listingId, price: l.price }; });
  },
  revise: (id, price, sku) => reviseListingPrice(id, price, sku),
  afterRaise: (id, oldP, newP) => keepAutoAcceptShare(id, oldP, newP),
  removeAds: (c, ids) => removeAds(c, ids),
  async getItem(id) { const r = await getLiveItem(id).catch(() => null); return !r || "error" in r ? null : r; },
  endItem: (id) => endItemByListingId(id),
  relist: (id) => relistItemByListingId(id),
};
// "Already ended" answers from EndItem mean it's off eBay: fine for a take-down.
const goneAlready = (e?: string) => !e || /invalid item|already ended|cannot be ended|not found|does not exist/i.test(e);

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
  const kind = p.kind as ProposalKind;
  const cands = undoCandidates((rows ?? []) as UndoItemRow[], now, kind);
  if (!cands.length) return fail("Nothing left to undo here (already undone, or more than 7 days ago).");
  const at = new Date(now).toISOString();
  const mark = (it: UndoItemRow, extra: Record<string, unknown>) => db.from("automation_proposal_items").update({ action: { ...it.action, ...extra } }).eq("id", it.id).eq("user_id", userId);

  if (kind === "promoted") {
    return ebayContext.run(connection, async () => {
      const { data: st } = await db.from("app_settings").select("promoted_campaign_id").eq("user_id", userId).maybeSingle();
      const camp = (st as { promoted_campaign_id?: string | null } | null)?.promoted_campaign_id;
      if (!camp || !deps.removeAds) return fail("Couldn't find your Listflow ad campaign. Nothing changed.");
      const r = await deps.removeAds(camp, cands.map((c) => String(c.ebay_listing_id)));
      if (r.error) return fail(`eBay didn't take them out: ${r.error}. Nothing changed; try again.`);
      const ok = new Set(r.removed);
      for (const c of cands) if (ok.has(String(c.ebay_listing_id))) await mark(c, { undoneAt: at });
      const failed = cands.length - cands.filter((c) => ok.has(String(c.ebay_listing_id))).length;
      return { total: cands.length, done: cands.length - failed, failed, skipped: [], message: undoSummary(cands.length, cands.length - failed, [], failed, "Stopped promoting") };
    });
  }

  if (kind === "last_chance" || kind === "list_drafts") {
    return ebayContext.run(connection, async () => {
      if (!deps.getItem || !deps.endItem) return fail("Not available right now.");
      let done = 0, failed = 0;
      const skipped: Array<{ id: string; reason: UndoSkip }> = [];
      const ids = cands.map((c) => c.draft_id).filter((x): x is string => !!x);
      const { data: drafts } = ids.length ? await db.from("drafts").select("id, ebay_listing_id").eq("user_id", userId).in("id", ids) : { data: [] };
      const linkOf = new Map((drafts ?? []).map((d) => [String(d.id), (d.ebay_listing_id as string | null) ?? null]));
      for (const it of cands) {
        if (kind === "last_chance") {
          const auction = String(it.action.auctionItemId);
          const why = auctionUndoSkip(await deps.getItem(auction));
          if (why) { skipped.push({ id: it.id, reason: why }); if (why === "sold_or_ended") await mark(it, { undoneAt: at, undoSkipped: why }); continue; }
          const ended = await deps.endItem(auction);
          if (!ended.success && !goneAlready(ended.error)) { failed++; await mark(it, { undoError: (ended.error ?? "eBay didn't end the auction.").slice(0, 300) }); continue; }
          const back = deps.relist ? await deps.relist(String(it.action.oldListingId)) : { success: false, error: "relist unavailable" };
          if (!back.success || !back.newItemId) {
            failed++;
            await mark(it, { undoneAt: at, undoError: `The auction ended, but putting the fixed-price listing back failed: relist it from Inventory → Ended. (${back.error ?? ""})`.slice(0, 300), settled: "undone" });
            if (it.draft_id) await db.from("drafts").update({ ebay_listing_id: null, ebay_listed_at: null, suggested_price: Number(it.action.price) || null }).eq("id", it.draft_id).eq("user_id", userId).eq("ebay_listing_id", auction);
            continue;
          }
          if (it.draft_id) {
            await saveListingLink(db, userId, it.draft_id, back.newItemId).catch(() => null);
            await db.from("drafts").update({ suggested_price: Number(it.action.price) || null }).eq("id", it.draft_id).eq("user_id", userId);
          }
          await mark(it, { undoneAt: at, settled: "undone", restoredItemId: back.newItemId });
          done++;
        } else {
          const listing = it.draft_id ? linkOf.get(it.draft_id) ?? null : null;
          const why = takeDownSkip(listing, listing ? await deps.getItem(listing) : null);
          if (why) { skipped.push({ id: it.id, reason: why }); if (why === "sold_or_ended") await mark(it, { undoneAt: at, undoSkipped: why }); continue; }
          const ended = await deps.endItem(listing!);
          if (!ended.success && !goneAlready(ended.error)) { failed++; await mark(it, { undoError: (ended.error ?? "eBay didn't end the listing.").slice(0, 300) }); continue; }
          await db.from("drafts").update({ ebay_listing_id: null, ebay_listed_at: null }).eq("id", it.draft_id!).eq("user_id", userId).eq("ebay_listing_id", listing!);
          await mark(it, { undoneAt: at, takenDown: listing });
          done++;
        }
      }
      if (done) invalidateListings(userId);
      return { total: cands.length, done, failed, skipped, message: undoSummary(cands.length, done, skipped, failed, kind === "last_chance" ? "Back to fixed price:" : "Took down") };
    });
  }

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
