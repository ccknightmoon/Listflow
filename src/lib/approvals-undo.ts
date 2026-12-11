// Undo for price drops Listflow made (approved or on its own), Dec 11, 2026
// (Sel: "the option just needs to be available ... make sure it actually
// does what it needs"; advisor layout). Pure: which items can go back and why
// the others can't. The server puts each one back with the normal eBay price
// call, only when the live price is still exactly what Listflow set.
import type { ProposalKind } from "@/lib/approvals";

export const UNDO_DAYS = 7;
const DAY = 86_400_000;
const toC = (n: number) => Math.round(n * 100);
const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Kinds that can be put back, and the note shown for the ones that can't. */
export const UNDO_NOTES: Partial<Record<ProposalKind, string>> = {
  watcher_offers: "Sent through eBay. Offers can't be taken back.",
  smart_relist: "These are new listings now (new item numbers), so they can't be put back.",
  buyer_feedback: "Feedback can't be taken back.",
  cover_photos: "The better photo stays first. To pick another, open the listing and choose the photo.",
};
/** Kinds with an Undo button (Sel, Dec 11: price drops, Promoted, no-bid auctions, listed drafts). */
export const UNDO_KINDS: readonly ProposalKind[] = ["price_drops", "promoted", "last_chance", "list_drafts"];
export const undoable = (kind: ProposalKind) => UNDO_KINDS.includes(kind);

/** Words for the Undo panel per kind. */
export const UNDO_TEXT: Partial<Record<ProposalKind, { title: (n: number) => string; body: string; confirm: string; keep: string }>> = {
  price_drops: { title: (n) => `Put back ${n} price${n === 1 ? "" : "s"}?`, body: "Each goes back to its price from before. Items that sold, ended or you re-priced since are left alone. People watching already got eBay's price-drop notice; that can't be taken back.", confirm: "Put prices back", keep: "Keep new prices" },
  promoted: { title: (n) => `Stop promoting ${n} item${n === 1 ? "" : "s"}?`, body: "They come out of your Listflow ad campaign. You're never charged for sales after that. Sales that already came through an ad keep their ad fee.", confirm: "Stop promoting", keep: "Keep promoting" },
  last_chance: { title: (n) => `Turn ${n} auction${n === 1 ? "" : "s"} back to fixed price?`, body: "Only auctions with no bids. Each auction ends and your fixed-price listing comes back at its old price (eBay gives it a new item number). Auctions with a bid are left alone.", confirm: "Back to fixed price", keep: "Keep the auctions" },
  list_drafts: { title: (n) => `Take down ${n} listing${n === 1 ? "" : "s"}?`, body: "Each listing ends on eBay and the item goes back to Drafts with everything you entered. Items that sold are left alone. To change a live listing, use Update instead: it keeps watchers and the item number.", confirm: "Take down", keep: "Keep them live" },
};

export interface UndoItemRow {
  id: string;
  ebay_listing_id: string | null;
  draft_id: string | null;
  title: string;
  action: Record<string, unknown>;
  exec_status: string | null;
  executed_at: string | null;
}

/** The price Listflow actually set (a price changed on the card wins over the plan). */
export const sentPrice = (a: Record<string, unknown>): number | null => num(a.sendTo) ?? num(a.to);

/** Items that were changed, aren't undone yet, and are inside the 7 days. */
export function undoCandidates(items: UndoItemRow[], now = Date.now(), kind: ProposalKind = "price_drops"): UndoItemRow[] {
  return items.filter((i) => {
    if (i.exec_status !== "done") return false;
    if (i.action?.undoneAt) return false;
    const t = i.executed_at ? Date.parse(i.executed_at) : NaN;
    if (!Number.isFinite(t) || now - t > UNDO_DAYS * DAY) return false;
    if (kind === "promoted") return !!i.ebay_listing_id;
    if (kind === "last_chance") return !!i.action?.auctionItemId && !!i.action?.oldListingId && !i.action?.settled;
    if (kind === "list_drafts") return !!i.draft_id;
    if (!i.ebay_listing_id) return false;
    if (i.action?.sale) return false; // eBay sale (markdown): ended in Seller Hub, not here
    return num(i.action?.from) != null && sentPrice(i.action) != null;
  });
}

/** Days left to undo (rounded up), or 0 when the window has passed. */
export function undoDaysLeft(executedAt: string | null | undefined, now = Date.now()): number {
  const t = executedAt ? Date.parse(executedAt) : NaN;
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.ceil((t + UNDO_DAYS * DAY - now) / DAY));
}

export type UndoSkip = "sold_or_ended" | "repriced" | "has_bids" | "not_live";
export const UNDO_SKIP_LABELS: Record<UndoSkip, string> = {
  sold_or_ended: "sold or ended",
  repriced: "re-priced since",
  has_bids: "already have a bid",
  not_live: "not live on eBay (nothing to take down)",
};

/** Auctions: only active ones with no bids and nothing sold can go back. */
export function auctionUndoSkip(live: { status: string; quantitySold: number; bidCount?: number } | null): UndoSkip | null {
  if (!live || live.status !== "Active" || live.quantitySold > 0) return "sold_or_ended";
  if ((live.bidCount ?? 0) > 0) return "has_bids";
  return null;
}

/** Listed drafts: only active, unsold listings come down. */
export function takeDownSkip(listingId: string | null, live: { status: string; quantitySold: number } | null): UndoSkip | null {
  if (!listingId) return "not_live";
  if (!live || live.status !== "Active" || live.quantitySold > 0) return "sold_or_ended";
  return null;
}

/** `live` = listingId -> price now (missing = not live any more). */
export function planUndoItems(items: UndoItemRow[], live: Map<string, number>): { restore: Array<UndoItemRow & { from: number; to: number }>; skipped: Array<{ id: string; reason: UndoSkip }> } {
  const restore: Array<UndoItemRow & { from: number; to: number }> = [];
  const skipped: Array<{ id: string; reason: UndoSkip }> = [];
  for (const i of items) {
    const now = live.get(String(i.ebay_listing_id));
    const to = sentPrice(i.action)!;
    const from = num(i.action.from)!;
    if (now == null) { skipped.push({ id: i.id, reason: "sold_or_ended" }); continue; }
    if (toC(now) !== toC(to)) { skipped.push({ id: i.id, reason: "repriced" }); continue; }
    restore.push({ ...i, from, to });
  }
  return { restore, skipped };
}

/** "Put back 22 of 25. 3 skipped: 2 sold or ended, 1 re-priced since." */
export function undoSummary(total: number, done: number, skipped: Array<{ reason: UndoSkip }>, failed: number, verb = "Put back"): string {
  const parts: string[] = [`${verb} ${done} of ${total}.`];
  if (skipped.length) {
    const by = new Map<UndoSkip, number>();
    for (const s of skipped) by.set(s.reason, (by.get(s.reason) ?? 0) + 1);
    parts.push(`${skipped.length} left alone: ${[...by].map(([r, n]) => `${n} ${UNDO_SKIP_LABELS[r]}`).join(", ")}.`);
  }
  if (failed) parts.push(`${failed} didn't go through; try again.`);
  return parts.join(" ");
}
