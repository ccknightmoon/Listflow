// One draft per item, even when the answer to the save gets lost (Dec 23, 2026).
//
// The batch page saves an item, and the phone is closed or drops the signal
// before the new draft's id comes back. Trying again used to make a second
// draft of the same item, and the first one kept its SKU. Now the page picks
// the draft's id itself, from the item's first photo (photo ids are UUIDs and
// survive a reload), so saving again finds the draft that's already there.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The id this item's draft gets, or undefined (old batches: the database picks one). */
export function draftSaveId(photos: ReadonlyArray<{ pid?: string } | undefined>, group: readonly number[]): string | undefined {
  // The lowest photo number, not the first shown: choosing another main photo must not change it.
  const pid = group.length ? photos[Math.min(...group)]?.pid : undefined;
  return pid && UUID.test(pid) ? pid.toLowerCase() : undefined;
}

export function parseSaveId(x: unknown): string | null {
  return typeof x === "string" && UUID.test(x) ? x.toLowerCase() : null;
}

/**
 * Is the draft already saved under this id really the same item? A photo can
 * move to another item after a save, so at least half of the saved draft's
 * photos must be in the new save.
 */
export function sameSavedItem(saved: readonly string[] | null | undefined, sent: readonly string[] | null | undefined): boolean {
  if (!saved?.length || !sent?.length) return true;
  const have = new Set(sent);
  return saved.filter((u) => have.has(u)).length * 2 >= saved.length;
}
