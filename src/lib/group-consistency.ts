// One garment per item (Sel, Dec 12: "no group ever gets mixed", and "if it
// has to move on its own, make sure it doesn't move incorrectly").
//
// Runs after the SKU-card split. Clues, from strongest:
//   1. SKU cards and their numbers (sku-markers.ts, sku-run.ts)
//   2. when each photo was taken (split-check.ts)
//   3. what each photo shows (photo-fingerprint.ts)
// Rules:
// - A photo is MOVED, or an item SPLIT, only when two independent clues
//   agree: the photo looks like the neighbouring item AND (a pause puts it
//   on the wrong side of the cut / a SKU number was skipped there). Every
//   automatic change is listed so the seller can undo it in one tap.
// - One clue alone never moves anything: the spot is flagged ("Check") with
//   a one-tap fix, and auto-start waits.
// - Clear agreement (every whole-item shot matches) quietly clears a
//   timing-only flag, so a long pause inside one item doesn't ask.
// - Nothing is ever dropped: every photo stays in exactly one item.
// Pure functions only -- tested in group-consistency.test.ts.

import { checkSplit, type GroupLearn, type Suspect } from "@/lib/split-check";
import { bodiesClashStrongly, clearlyOneItem, identityOf, isBody, photoFit, bodiesConflict, type Fingerprint } from "@/lib/photo-fingerprint";

type Fps = ReadonlyArray<Fingerprint | null | undefined>;
type Times = Array<number | null | undefined> | null | undefined;

export interface Correction {
  kind: "move" | "split";
  /** Plain words, item numbers as they are AFTER all corrections. */
  text: string;
}

export interface SettleResult {
  groups: number[][];
  codes: Array<string | undefined>;
  corrections: Correction[];
  suspects: Suspect[];
}

const fpOf = (fps: Fps, i: number) => fps[i] ?? null;
const bodiesOf = (fps: Fps, photos: number[]) => photos.map((i) => fpOf(fps, i)).filter(isBody);

/**
 * Pure: an item that is really two items, one after the other (e.g. photos
 * 1-8 a red tee, 9-15 black jeans). Needs 2+ whole-item shots on each side
 * that agree among themselves and clash with every shot on the other side.
 * Returns the position (in the group) of the first whole-item shot of the
 * second item and the range where the cut can be (neutral close-ups between).
 */
export function findTwoItems(photos: number[], fps: Fps, opts: { strong?: boolean } = {}): { firstB: number; lastA: number } | null {
  const bodyPos = photos.map((p, k) => (isBody(fpOf(fps, p)) ? k : -1)).filter((k) => k >= 0);
  if (bodyPos.length < 4) return null;
  const f = (k: number) => fpOf(fps, photos[k]) as Fingerprint;
  for (let j = 1; j < bodyPos.length - 2; j++) {
    const a = bodyPos.slice(0, j + 1), b = bodyPos.slice(j + 1);
    const inner = (xs: number[]) => xs.every((x, n) => xs.slice(n + 1).every((y) => !bodiesConflict(f(x), f(y))));
    if (!inner(a) || !inner(b)) continue;
    if (!a.every((x) => b.every((y) => bodiesConflict(f(x), f(y))))) continue;
    // Acting by itself needs a different kind of item or fabric, never colour alone.
    if (opts.strong && !a.every((x) => b.every((y) => bodiesClashStrongly(f(x), f(y))))) continue;
    return { firstB: b[0], lastA: a[a.length - 1] };
  }
  return null;
}

/** Numbers keep the card's width ("0042" -> "0043"). */
function bump(code: string | undefined, by: number): string | undefined {
  if (!code || !/^\d{1,9}$/.test(code)) return undefined;
  const n = Number(code) + by;
  return n < 0 ? undefined : String(n).padStart(code.length, "0");
}

/** The card between this item and the next/previous one was skipped (n, n+2). */
function skippedNear(codes: Array<string | undefined>, g: number, position: "first" | "last" | undefined): boolean {
  const n = (c: string | undefined) => (c && /^\d{1,9}$/.test(c) ? Number(c) : null);
  if (position === "first") { const a = n(codes[g]), b = n(codes[g + 1]); return a !== null && b !== null && b === a + 2; }
  const a = n(codes[g - 1]), b = n(codes[g]);
  return a !== null && b !== null && b === a + 2;
}

/** Leading (or trailing) photos that clash with their item: the run from the edge up to the first photo that clearly fits. */
function edgeBlock(photos: number[], fps: Fps, ident: Fingerprint[], from: "start" | "end"): number[] {
  const order = from === "start" ? photos : [...photos].reverse();
  const block: number[] = [];
  for (const p of order) {
    const fit = photoFit(fpOf(fps, p), ident);
    if (fit === "fits") break;
    block.push(p);
  }
  // Neutral photos (tag close-ups) next to the clean part stay with it.
  while (block.length && photoFit(fpOf(fps, block[block.length - 1]), ident) !== "conflict") block.pop();
  if (!block.length) return [];
  // Most of the item clashing means the identity itself is in doubt.
  if (block.length * 2 >= photos.length) return [];
  return from === "start" ? block : block.reverse();
}

/** All photos fit the other item (none clash with it, at least one clearly fits). */
function fitsItem(block: number[], fps: Fps, ident: Fingerprint[] | null): boolean {
  if (!ident) return false;
  const fits = block.map((p) => photoFit(fpOf(fps, p), ident));
  return !fits.includes("conflict") && fits.includes("fits");
}

export function settleGroups(input: {
  groups: number[][];
  codes: Array<string | undefined>;
  fps: Fps;
  times?: Times;
  position?: "first" | "last";
  learn?: GroupLearn | null;
  /** Photos whose card search failed (no answer from the AI). */
  unread?: number[];
  /** false = flags only, nothing moved (used after the seller taps Undo). */
  autoFix?: boolean;
}): SettleResult {
  const autoFix = input.autoFix !== false;
  const { fps, times, position, learn } = input;
  let groups = input.groups.map((g) => [...g]);
  let codes = [...input.codes];
  while (codes.length < groups.length) codes.push(undefined);
  const corrections: Array<{ kind: "move" | "split"; photo: number; to?: number; n?: number; why: string }> = [];

  // --- 1. Moves: a pause says "wrong side of the cut" AND a whole-item shot
  // among those photos is clearly another kind of item (or fabric) than its
  // item and fits the neighbour. Close-ups never move by themselves. Applied
  // one at a time against the current items; an item always keeps 2+ photos
  // and a whole-item shot.
  const first = checkSplit({ groups, times, codes, position, learn });
  const moved = new Set<number>();
  for (const s of autoFix ? first : []) {
    if (s.kind !== "cut_off" || !s.fix?.move || s.photos.some((p) => moved.has(p))) continue;
    const from = groups.findIndex((g) => g.includes(s.photos[0]));
    if (from < 0 || !s.photos.every((p) => groups[from].includes(p))) continue;
    const to = s.fix.move.to === "next" ? from + 1 : from - 1;
    if (to < 0 || to >= groups.length) continue;
    const rest = groups[from].filter((p) => !s.photos.includes(p));
    if (rest.length < 2 || !bodiesOf(fps, rest).length) continue;
    const own = identityOf(rest.map((p) => fpOf(fps, p)));
    const nb = identityOf(groups[to].map((p) => fpOf(fps, p)));
    if (!own || !nb) continue;
    const bodies = s.photos.map((p) => fpOf(fps, p)).filter(isBody);
    const clearlyOther = bodies.some((b) => own.filter((o) => bodiesClashStrongly(b, o)).length * 2 > own.length);
    if (!clearlyOther || !fitsItem(s.photos, fps, nb) || bodies.some((b) => nb.some((n) => bodiesConflict(b, n)))) continue;
    groups[from] = rest;
    groups[to] = to > from ? [...s.photos, ...groups[to]] : [...groups[to], ...s.photos];
    s.photos.forEach((p) => moved.add(p));
    corrections.push({ kind: "move", photo: s.photos[0], n: s.photos.length, why: "they were taken after a pause and show that item" });
  }

  // --- 2. Splits: two different items inside one AND (a long pause between them OR a skipped SKU number).
  const pauses = checkSplit({ groups, times, codes, position, learn }).filter((s) => s.kind === "pause_inside");
  const t = (i: number) => (times ? times[i] : null);
  for (let g = autoFix ? groups.length - 1 : -1; g >= 0; g--) {
    const two = findTwoItems(groups[g], fps, { strong: true });
    if (!two) continue;
    const region = groups[g].slice(two.lastA + 1, two.firstB + 1);
    const pause = pauses.find((s) => s.group === g && s.fix?.splitAt !== undefined && region.includes(s.fix.splitAt));
    const skipped = skippedNear(codes, g, position);
    if (!pause && !skipped) continue;
    // Where the second item starts: the pause, else the biggest gap between
    // the two items' shots. With close-ups in between and no times, it's
    // unclear whose they are: ask instead.
    let at = two.firstB;
    if (pause) at = groups[g].indexOf(pause.fix!.splitAt!);
    else if (region.length > 1) {
      const ks = Array.from({ length: two.firstB - two.lastA }, (_, n) => two.lastA + 1 + n);
      const gaps = ks.map((k) => { const x = t(groups[g][k]), y = t(groups[g][k - 1]); return typeof x === "number" && typeof y === "number" ? x - y : null; });
      if (gaps.some((d) => d === null)) continue;
      // Only a clear winner: at least 5 s and twice the next-biggest gap. A tie = ask.
      const sorted = [...(gaps as number[])].sort((x, y) => y - x);
      if (sorted[0] < 5_000 || sorted[0] < 2 * (sorted[1] ?? 0)) continue;
      at = ks[(gaps as number[]).indexOf(sorted[0])];
    }
    const a = groups[g].slice(0, at), b = groups[g].slice(at);
    if (!a.length || !b.length) continue;
    const code = codes[g];
    // The card that's there belongs to the half next to it; the missed card's number is the skipped one.
    const [codeA, codeB] = position === "first"
      ? [code, skipped ? bump(code, 1) : undefined]
      : [skipped ? bump(code, -1) : undefined, code];
    groups = [...groups.slice(0, g), a, b, ...groups.slice(g + 1)];
    codes = [...codes.slice(0, g), codeA, codeB, ...codes.slice(g + 1)];
    corrections.push({ kind: "split", photo: b[0], why: pause && skipped ? "two different items, a long pause and a skipped SKU number" : pause ? "two different items with a long pause between them" : "two different items and a skipped SKU number" });
  }

  // Never leave an empty item (guards above should make this impossible).
  for (let g = groups.length - 1; g >= 0; g--) if (!groups[g].length) { groups.splice(g, 1); codes.splice(g, 1); }

  // --- 3. What's left: flags only (one clue, or clues that disagree).
  const flags = checkSplit({ groups, times, codes, position, learn }).filter((s) => {
    const photos = groups[s.group] ?? [];
    const one = clearlyOneItem(photos.map((p) => fpOf(fps, p)));
    if (s.kind === "huge") return !one;
    if (s.kind === "pause_inside") return !one;
    // A skipped number stays flagged even when the photos agree: two near-identical items look like one.
    if (s.kind === "cut_off" && s.fix?.move) {
      const to = s.fix.move.to === "next" ? s.group + 1 : s.group - 1;
      const own = identityOf(photos.filter((p) => !s.photos.includes(p)).map((p) => fpOf(fps, p)));
      const nb = identityOf((groups[to] ?? []).map((p) => fpOf(fps, p)));
      // Clearly this item and clearly not the neighbour: the pause was just a pause.
      const stays = fitsItem(s.photos, fps, own) && !!nb && s.photos.some((p) => photoFit(fpOf(fps, p), nb) === "conflict");
      return !stays;
    }
    return true;
  });

  const flagged = new Set<number>(flags.flatMap((s) => s.photos));
  const busy = new Set<number>(flags.map((s) => s.group));
  groups.forEach((photos, g) => {
    const fpsHere = photos.map((p) => fpOf(fps, p));
    const two = findTwoItems(photos, fps);
    if (two) {
      if (!busy.has(g)) flags.push({ kind: "two_items", group: g, photos: [photos[two.firstB]], fix: { splitAt: photos[two.firstB] }, before: photos.slice(Math.max(0, two.lastA - 1), two.lastA + 1), after: photos.slice(two.firstB, two.firstB + 2) });
      return;
    }
    const ident = identityOf(fpsHere);
    if (!ident) {
      // Whole-item shots that disagree with no clear majority: can't tell which photos are which.
      const bodies = fpsHere.filter(isBody);
      const clash = bodies.some((x, n) => bodies.slice(n + 1).some((y) => bodiesConflict(x, y)));
      if (clash && !busy.has(g)) flags.push({ kind: "two_items", group: g, photos: [] });
      return;
    }
    const done = new Set<number>();
    for (const side of ["start", "end"] as const) {
      const block = edgeBlock(photos, fps, ident, side).filter((p) => !flagged.has(p));
      if (!block.length) continue;
      const to = side === "start" ? g - 1 : g + 1;
      const nb = to >= 0 && to < groups.length ? identityOf(groups[to].map((p) => fpOf(fps, p))) : null;
      const fix = fitsItem(block, fps, nb) ? { move: { photos: block, to: side === "start" ? "prev" as const : "next" as const } } : undefined;
      const rest = photos.filter((p) => !block.includes(p));
      flags.push({ kind: "odd_photo", group: g, photos: block, fix, before: block.slice(0, 2), after: rest.slice(0, 2) });
      block.forEach((p) => done.add(p));
    }
    // A clashing photo in the middle: show it, no automatic place to put it.
    const middle = photos.filter((p) => !done.has(p) && !flagged.has(p) && photoFit(fpOf(fps, p), ident) === "conflict");
    if (middle.length) flags.push({ kind: "odd_photo", group: g, photos: middle, before: middle.slice(0, 1), after: photos.filter((p) => !middle.includes(p)).slice(0, 2) });
  });

  const unread = new Set(input.unread ?? []);
  if (unread.size) groups.forEach((photos, g) => { if (photos.some((p) => unread.has(p))) flags.push({ kind: "unread", group: g, photos: [] }); });

  // Item numbers in the correction notes = where the photos are now.
  const itemOf = (photo: number) => groups.findIndex((g) => g.includes(photo)) + 1;
  const out: Correction[] = corrections.map((c) => c.kind === "move"
    ? { kind: "move", text: `Moved ${c.n === 1 ? "1 photo" : `${c.n} photos`} to Item ${itemOf(c.photo)}: ${c.why}.` }
    : { kind: "split", text: `Split into Items ${itemOf(c.photo) - 1} and ${itemOf(c.photo)}: ${c.why}.` });

  return { groups, codes, corrections: out, suspects: flags.sort((x, y) => x.group - y.group) };
}
