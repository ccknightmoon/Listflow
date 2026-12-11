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
  smart_relist: "These are new listings now. To reverse one, end it from Inventory.",
  last_chance: "These became auctions with new item numbers. To reverse one, end it from Inventory.",
  list_drafts: "These are live on eBay. To take one down, end it from Inventory.",
  buyer_feedback: "Feedback can't be taken back.",
  promoted: "To stop promoting an item, remove it from the campaign in Seller Hub (Marketing).",
  cover_photos: "To change a first photo back, open the listing and pick the photo.",
};
export const undoable = (kind: ProposalKind) => kind === "price_drops";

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
export function undoCandidates(items: UndoItemRow[], now = Date.now()): UndoItemRow[] {
  return items.filter((i) => {
    if (i.exec_status !== "done" || !i.ebay_listing_id) return false;
    if (i.action?.undoneAt) return false;
    if (i.action?.sale) return false; // eBay sale (markdown): ended in Seller Hub, not here
    const t = i.executed_at ? Date.parse(i.executed_at) : NaN;
    if (!Number.isFinite(t) || now - t > UNDO_DAYS * DAY) return false;
    return num(i.action?.from) != null && sentPrice(i.action) != null;
  });
}

/** Days left to undo (rounded up), or 0 when the window has passed. */
export function undoDaysLeft(executedAt: string | null | undefined, now = Date.now()): number {
  const t = executedAt ? Date.parse(executedAt) : NaN;
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.ceil((t + UNDO_DAYS * DAY - now) / DAY));
}

export type UndoSkip = "sold_or_ended" | "repriced";
export const UNDO_SKIP_LABELS: Record<UndoSkip, string> = {
  sold_or_ended: "sold or ended",
  repriced: "re-priced since",
};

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
export function undoSummary(total: number, done: number, skipped: Array<{ reason: UndoSkip }>, failed: number): string {
  const parts: string[] = [`Put back ${done} of ${total}.`];
  if (skipped.length) {
    const by = new Map<UndoSkip, number>();
    for (const s of skipped) by.set(s.reason, (by.get(s.reason) ?? 0) + 1);
    parts.push(`${skipped.length} left alone: ${[...by].map(([r, n]) => `${n} ${UNDO_SKIP_LABELS[r]}`).join(", ")}.`);
  }
  if (failed) parts.push(`${failed} didn't go through; try again.`);
  return parts.join(" ");
}
