// Self-check for a SKU-card split (Dec 11, 2026, Sel: "as accurate as possible").
//
// A SKU card makes a near-certain cut, so mistakes come from: a missed or
// unread card, a card read wrong, a photo on the wrong side of a cut, or
// photos out of order. These checks use only what the batch already has
// (capture times + card numbers) and cost nothing. They never move a photo:
// they flag it, say why in plain words, and offer a one-tap fix.
// Pure functions only -- tested in split-check.test.ts.

export type SuspectKind = "cut_off" | "pause_inside" | "skipped_number" | "huge" | "out_of_order" | "odd_photo" | "two_items" | "unread";

export interface Fix {
  /** Move these photos to the neighbouring item (they belong there). */
  move?: { photos: number[]; to: "prev" | "next" };
  /** Start a new item at this photo. */
  splitAt?: number;
}

/** Learned from Sel's answers on flagged spots ("It's fine" vs a fix). Server-kept in speed_settings.groupLearn. */
export interface GroupLearn { pauseOk: number; pauseFixed: number; cutOk: number; cutFixed: number }

export function parseGroupLearn(v: unknown): GroupLearn {
  const o = (v ?? {}) as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.min(Math.floor(x), 100_000) : 0);
  return { pauseOk: n(o.pauseOk), pauseFixed: n(o.pauseFixed), cutOk: n(o.cutOk), cutFixed: n(o.cutFixed) };
}

/** Pure: one more answer. Only pause/cut flags teach anything. */
export function recordGroupFeedback(stats: unknown, kind: unknown, outcome: unknown): GroupLearn {
  const s = parseGroupLearn(stats);
  const ok = outcome === "fine";
  if (outcome !== "fine" && outcome !== "fixed") return s;
  if (kind === "pause_inside") return ok ? { ...s, pauseOk: s.pauseOk + 1 } : { ...s, pauseFixed: s.pauseFixed + 1 };
  if (kind === "cut_off") return ok ? { ...s, cutOk: s.cutOk + 1 } : { ...s, cutFixed: s.cutFixed + 1 };
  return s;
}

/**
 * Pure: how picky to be for this seller. Mostly "It's fine" answers (3+,
 * and 3x the fixes) = they take long pauses within an item, so ask only
 * for longer ones. Never looser than the defaults, never past 2x.
 */
export function learnedThresholds(stats: GroupLearn | null | undefined): { minLongPauseMs: number; nearbyFactor: number } {
  const s = parseGroupLearn(stats);
  const mostlyFine = (ok: number, fixed: number) => ok >= 3 && ok >= fixed * 3;
  return {
    minLongPauseMs: mostlyFine(s.pauseOk, s.pauseFixed) ? MIN_LONG_PAUSE_MS * 2 : MIN_LONG_PAUSE_MS,
    nearbyFactor: mostlyFine(s.cutOk, s.cutFixed) ? 3 : 2,
  };
}

export interface Suspect {
  kind: SuspectKind;
  /** Group index (0-based) when the check ran. */
  group: number;
  /** Photos to mark "Check". */
  photos: number[];
  fix?: Fix;
  /** For an AI look: photos just before / after the doubtful spot. */
  before?: number[];
  after?: number[];
}

/** An item with more photos than this is worth a look even when nothing else looks off. */
export const HUGE_ITEM_PHOTOS = 30;
const MIN_LONG_PAUSE_MS = 60_000;
const MIN_NEARBY_PAUSE_MS = 30_000;

type Times = Array<number | null | undefined> | null | undefined;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Pure: card numbers that break a clean run are probably misread
 * (seen Dec 11: 1755 read as "1955", 1757 as "157"). When the item before
 * is n and the item after is n+2, this one is n+1. Returns the fixed codes
 * and what changed.
 */
export function fixSkuSequence(codes: Array<string | undefined>): { codes: Array<string | undefined>; fixed: Array<{ group: number; from: string; to: string }> } {
  const out = [...codes];
  const fixed: Array<{ group: number; from: string; to: string }> = [];
  const n = (c: string | undefined) => (c && /^\d{1,9}$/.test(c) ? Number(c) : null);
  for (let k = 1; k < out.length - 1; k++) {
    const a = n(out[k - 1]), b = n(out[k + 1]), here = out[k];
    if (a === null || b === null || b !== a + 2) continue;
    const want = String(a + 1).padStart(String(out[k - 1]).length, "0");
    if (here === want) continue;
    if (out.includes(want)) continue;
    fixed.push({ group: k, from: here ?? "", to: want });
    out[k] = want;
  }
  return { codes: out, fixed };
}

/**
 * Pure: look for spots that don't fit how the batch was shot.
 * - cut_off: a card cut with almost no pause, but a much longer pause a
 *   photo or two away -- those photos are on the wrong side of the cut.
 * - pause_inside: a long pause inside one item = probably a missed card.
 * - skipped_number: card numbers jump by 2 = a card in between was missed.
 * - huge: more than HUGE_ITEM_PHOTOS photos.
 * - out_of_order: photos inside an item go back in time.
 */
export function checkSplit(input: {
  groups: number[][];
  times?: Times;
  codes?: Array<string | undefined>;
  position?: "first" | "last";
  learn?: GroupLearn | null;
}): Suspect[] {
  const { groups } = input;
  const t = input.times;
  const out: Suspect[] = [];
  const th = learnedThresholds(input.learn);
  const hasTimes = !!t && groups.every((g) => g.every((i) => num(t[i])));
  const time = (i: number) => (t as number[])[i];

  if (hasTimes) {
    const inner: number[] = [];
    for (const g of groups) for (let p = 1; p < g.length; p++) inner.push(time(g[p]) - time(g[p - 1]));
    const typical = Math.max(median(inner.filter((d) => d >= 0)), 1_000);
    const longPause = Math.max(th.minLongPauseMs, typical * 4);

    groups.forEach((g, k) => {
      for (let p = 1; p < g.length; p++) {
        const d = time(g[p]) - time(g[p - 1]);
        if (d < 0) { out.push({ kind: "out_of_order", group: k, photos: [g[p]] }); break; }
      }
    });

    const flagged = new Set<number>();
    for (let k = 0; k < groups.length - 1; k++) {
      const a = groups[k], b = groups[k + 1];
      if (!a.length || !b.length) continue;
      const cut = time(b[0]) - time(a[a.length - 1]);
      const bar = Math.max(cut * th.nearbyFactor, MIN_NEARBY_PAUSE_MS);
      // Photos at the end of item k that belong to item k+1 (pause before them).
      let moved = false;
      for (let back = 1; back <= 2 && back < a.length; back++) {
        const p = a.length - back;
        if (time(a[p]) - time(a[p - 1]) >= bar) {
          const photos = a.slice(p);
          out.push({ kind: "cut_off", group: k, photos, fix: { move: { photos, to: "next" } }, before: a.slice(Math.max(0, p - 2), p), after: photos.slice(0, 2) });
          photos.forEach((i) => flagged.add(i));
          moved = true;
          break;
        }
      }
      if (moved) continue;
      // Photos at the start of item k+1 that belong to item k (pause after them).
      for (let fwd = 1; fwd <= 2 && fwd < b.length; fwd++) {
        if (time(b[fwd]) - time(b[fwd - 1]) >= bar) {
          const photos = b.slice(0, fwd);
          out.push({ kind: "cut_off", group: k + 1, photos, fix: { move: { photos, to: "prev" } }, before: photos.slice(-2), after: b.slice(fwd, fwd + 2) });
          photos.forEach((i) => flagged.add(i));
          break;
        }
      }
    }

    groups.forEach((g, k) => {
      for (let p = 1; p < g.length; p++) {
        if (flagged.has(g[p]) || flagged.has(g[p - 1])) continue;
        const d = time(g[p]) - time(g[p - 1]);
        if (d >= longPause) {
          out.push({ kind: "pause_inside", group: k, photos: [g[p]], fix: { splitAt: g[p] }, before: g.slice(Math.max(0, p - 2), p), after: g.slice(p, p + 2) });
          break;
        }
      }
    });
  }

  const codes = input.codes ?? [];
  const n = (c: string | undefined) => (c && /^\d{1,9}$/.test(c) ? Number(c) : null);
  for (let k = 0; k < groups.length - 1; k++) {
    const a = n(codes[k]), b = n(codes[k + 1]);
    if (a === null || b === null || b !== a + 2) continue;
    // Missed card: its item's photos joined the item whose card came next (last) / before (first).
    const g = input.position === "first" ? k : k + 1;
    if (out.some((s) => s.group === g && s.kind === "pause_inside")) continue;
    out.push({ kind: "skipped_number", group: g, photos: [] });
  }

  const limit = hugeLimit(groups.map((g) => g.length));
  groups.forEach((g, k) => {
    if (g.length > limit && !out.some((s) => s.group === k)) out.push({ kind: "huge", group: k, photos: [] });
  });

  return out.sort((x, y) => x.group - y.group);
}

/**
 * Pure: how many photos is "a lot" for one item in THIS batch: 2.5x the
 * batch's typical item, at least 12, never above HUGE_ITEM_PHOTOS. (Dec 12:
 * a 19-photo item mixing several garments slipped under the fixed 30.)
 * Small batches (under 4 items) keep the fixed limit.
 */
export function hugeLimit(sizes: number[]): number {
  if (sizes.length < 4) return HUGE_ITEM_PHOTOS;
  return Math.min(HUGE_ITEM_PHOTOS, Math.max(12, Math.ceil(median(sizes) * 2.5)));
}

/** Plain words for one suspect (item numbers are 1-based). */
export function suspectText(s: Suspect, codes?: Array<string | undefined>): string {
  const item = `Item ${s.group + 1}`;
  const n = s.photos.length;
  switch (s.kind) {
    case "cut_off":
      return s.fix?.move?.to === "next"
        ? `${item}: the last ${n === 1 ? "photo was" : `${n} photos were`} taken after a pause, so ${n === 1 ? "it probably belongs" : "they probably belong"} to Item ${s.group + 2}.`
        : `${item}: the first ${n === 1 ? "photo was" : `${n} photos were`} taken right after Item ${s.group}, so ${n === 1 ? "it probably belongs" : "they probably belong"} there.`;
    case "pause_inside":
      return `${item}: a long pause in the middle. A SKU photo may be missing, so this could be two items.`;
    case "skipped_number": {
      const c = codes?.[s.group];
      return `${item}${c ? ` (SKU ${c})` : ""}: a SKU number before it was skipped, so a card may be missing and this could be two items.`;
    }
    case "huge":
      return `${item}: a lot of photos for one item. Make sure it's only one item.`;
    case "out_of_order":
      return `${item}: photos aren't in the order they were taken. Check that they're all the same item.`;
    case "odd_photo":
      if (s.fix?.move) return `${item}: ${n === 1 ? "this photo looks" : `${n} photos look`} like Item ${s.fix.move.to === "next" ? s.group + 2 : s.group}, not this one.`;
      return `${item}: ${n === 1 ? "this photo doesn't" : `${n} photos don't`} look like the rest of the item.`;
    case "two_items":
      return s.fix?.splitAt !== undefined ? `${item}: looks like two different items. Split it where the second one starts?` : `${item}: the photos show more than one item.`;
    case "unread":
      return `${item}: some photos couldn't be checked for SKU photos. Make sure it's one item.`;
  }
}
