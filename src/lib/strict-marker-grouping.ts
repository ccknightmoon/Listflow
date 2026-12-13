// Strict SKU-marker grouping (Dec 13, 2026, Sel's rule).
//
// Photos come in shot order and every item ends with ONE marker photo: a
// SKU card, the item in a poly bag with the SKU written on the bag, or a
// label with the number. Items are cut at markers and NOTHING else: no
// splitting on pauses, no moving photos by how they look. Anything doubtful
// (a skipped number, a far-too-big item, photos after the last marker) gets
// a sharp second look at just that item, and is otherwise shown to the
// seller -- never guessed.
//
// Pure functions only (tested in strict-marker-grouping.test.ts).

import { checkSplit, type Suspect } from "@/lib/split-check";

export interface FoundMarker {
  /** Batch photo index. */
  index: number;
  code: string;
}

/** Pure: only the doubts that don't come from timing or looks (skipped number, huge item). */
export function strictSuspects(groups: number[][], codes: Array<string | undefined>, position: "first" | "last"): Suspect[] {
  const out = checkSplit({ groups, codes, position }).filter((s) => s.kind === "skipped_number" || s.kind === "huge");
  // A missed marker with no number gap (e.g. the very first item's) shows up
  // only as an item about twice the batch's usual size.
  if (groups.length >= 3) {
    const sizes = groups.map((g) => g.length).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)];
    const bar = Math.max(6, Math.ceil(median * 1.8));
    groups.forEach((g, k) => {
      if (g.length >= bar && !out.some((s) => s.group === k)) out.push({ kind: "huge", group: k, photos: [] });
    });
  }
  return out.sort((x, y) => x.group - y.group);
}

const num = (c: string | undefined) => (c && /^\d{1,9}$/.test(c) ? Number(c) : null);

/**
 * Pure: the SKU missing inside group k when the run skips a number
 * (cards last: group k's own code is n+2 and the one before is n, so its
 * photos also hold item n+1, whose marker was missed). Null when unknown.
 */
export function missingCode(codes: Array<string | undefined>, k: number, position: "first" | "last"): string | null {
  if (position === "last") {
    const a = num(codes[k - 1]), b = num(codes[k]);
    if (a !== null && b !== null && b === a + 2) return pad(a + 1, codes[k]!);
  } else {
    const a = num(codes[k]), b = num(codes[k + 1]);
    if (a !== null && b !== null && b === a + 2) return pad(a + 1, codes[k]!);
  }
  return null;
}

function pad(n: number, like: string): string {
  const s = String(n);
  return s.length < like.length ? s.padStart(like.length, "0") : s;
}

/**
 * Pure: a second look at ONE doubtful group found marker(s) inside it.
 * Splits it only when the answer is unambiguous:
 *  - skipped number: exactly one marker reading exactly the missing number;
 *  - huge item: exactly one marker with a number no other item uses.
 * The marker photo leaves the listing photos; the new item gets its code.
 * Returns null (no change) otherwise.
 */
export function splitAtFoundMarker(
  groups: number[][],
  codes: Array<string | undefined>,
  k: number,
  found: FoundMarker[],
  opts: { position: "first" | "last"; expected: string | null },
): { groups: number[][]; codes: Array<string | undefined>; code: string } | null {
  const g = groups[k];
  if (!g) return null;
  const inside = found.filter((m) => g.includes(m.index) && m.code.trim());
  if (inside.length !== 1) return null;
  const m = inside[0];
  const code = m.code.trim();
  if (opts.expected !== null) {
    if (code !== opts.expected) return null;
  } else if (!/^\d{1,9}$/.test(code) || codes.includes(code)) {
    return null;
  }
  const at = g.indexOf(m.index);
  const before = g.slice(0, at);
  const after = g.slice(at + 1);
  if (!before.length || !after.length) return null;
  const nextGroups = groups.slice();
  const nextCodes = codes.slice();
  if (opts.position === "last") {
    // The found marker closes the photos before it; the rest keep group k's own marker.
    nextGroups.splice(k, 1, before, after);
    nextCodes.splice(k, 1, code, codes[k]);
  } else {
    nextGroups.splice(k, 1, before, after);
    nextCodes.splice(k, 1, codes[k], code);
  }
  return { groups: nextGroups, codes: nextCodes, code };
}

/** Pure: photos after the last marker (cards last) -- an item still waiting for its SKU photo. */
export function openTail(groups: number[][], codes: Array<string | undefined>, position: "first" | "last", lastMarkerIndex: number): number {
  if (position !== "last" || !groups.length) return 0;
  const last = groups[groups.length - 1];
  return last.length && last[0] > lastMarkerIndex && !codes[groups.length - 1] ? last.length : 0;
}

/** Plain words for when no marker was found at all (nothing is guessed). */
export const NO_MARKERS_MESSAGE =
  "Couldn't find any SKU photos in these pictures, so nothing was grouped. If each item ends with a SKU photo (card, bag or label), tap ✂ on those photos below and then Make drafts. To group by look instead, set “SKU card photo” to Off in Settings → Listing → Listing speed.";
