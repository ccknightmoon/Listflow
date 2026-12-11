// Speed plan Phase 3: in-app camera mode helpers (pure).
// Shot guidance per item, which items are finished while Sel keeps shooting
// (so their analysis can start right away), and a stable key per item so a
// result computed during shooting is reused when the batch is analysed.
import { buildGroupsFromDividers } from "@/lib/manual-dividers";

/** What to shoot next for the current item (photo count so far). */
// Round 5 (Sel, Dec 11): many used items have no tag. The tag step is only a
// hint ("if it has one"); nothing ever waits for it. With no tag, the tape
// shots are what the size is taken from.
export const SHOT_GUIDE = ["Front", "Back", "Tag (if it has one)", "Flaws / details", "Tape: pit to pit / waist", "Tape: length"] as const;

export function nextShotHint(photosInItem: number): string {
  if (photosInItem === 2) return "Tag, if it has one. No tag? Skip it: the size comes from the tape shots.";
  return photosInItem < SHOT_GUIDE.length ? SHOT_GUIDE[photosInItem] : "Anything else (optional)";
}

/** Checklist ticks for the current item: the first N guide steps are done. */
export function shotChecklist(photosInItem: number): Array<{ label: string; done: boolean }> {
  return SHOT_GUIDE.slice(0, 5).map((label, i) => ({ label, done: photosInItem > i }));
}

/** Stable key for an item's photos (a pre-computed result is reused only for exactly these photos). */
export function groupKey(group: number[]): string {
  return [...group].sort((a, b) => a - b).join(",");
}

/**
 * Items that are finished while the camera is still open: every group except
 * the last one (Sel may still add to it), unless `closedAll` (camera done).
 */
export function finishedGroups(cards: Set<number>, starts: Set<number>, total: number, closedAll = false): number[][] {
  const groups = buildGroupsFromDividers(cards, starts, total);
  return closedAll ? groups : groups.slice(0, -1);
}

/**
 * The SKU card photo that belongs to a group. The camera records which item
 * each card was for: "prev" = shot after the item's photos (card last),
 * "next" = shot before them (card first).
 */
export function cardFor(group: number[], owner: ReadonlyMap<number, "prev" | "next">): number | null {
  if (!group.length) return null;
  const after = group[group.length - 1] + 1, before = group[0] - 1;
  if (owner.get(after) === "prev") return after;
  if (owner.get(before) === "next") return before;
  return null;
}

/**
 * Which item a SKU-card shot belongs to (Dec 4 hardening). Before any photo of
 * the current item it always starts it ("next"). After photos it depends on
 * how Sel shoots: card LAST = it ends this item ("prev"); card FIRST = it
 * starts the next one ("next"). `mode` comes from Settings (First/Last) or,
 * on Automatic, from the session's first card. Before this, a card-first
 * session gave every item the NEXT item's SKU.
 */
export function cardRoleFor(photosInItem: number, mode: "first" | "last" | null): "prev" | "next" {
  if (photosInItem === 0) return "next";
  return mode === "first" ? "next" : "prev";
}

/** Card mode for this camera session: Settings First/Last win; Automatic learns from the first card shot. */
export function sessionCardMode(setting: string | undefined, learned: "first" | "last" | null): "first" | "last" | null {
  if (setting === "first" || setting === "last") return setting;
  return learned;
}
