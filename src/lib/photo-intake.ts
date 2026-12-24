// Photos coming in from one pick (Dec 22, 2026: Sel's 196-photo pick looked
// frozen). The iPhone copies every picked photo, one by one, BEFORE it closes
// its photo screen (WebKit bug 325067); a web page can't draw over that. What
// we control starts the moment the files arrive: show it right then, and show
// each picture as soon as it's ready.
//
// A small store of its own so a 200-photo pick doesn't re-render the whole
// batch page 200 times. Preview only: the batch's real photo list still
// changes once, when the pick is complete.

export interface IntakeState {
  total: number;
  done: number;
  /** Small pictures ready so far, in shot order (holes = not ready yet). */
  thumbs: Array<string | undefined>;
  /** Seconds left at the speed so far; null until there's enough to go by. */
  leftSec: number | null;
}

export interface IntakeStore {
  get(): IntakeState | null;
  subscribe(fn: () => void): () => void;
  begin(total: number): void;
  /** The real count, once screenshots / over-the-limit photos are left out. */
  setTotal(total: number): void;
  ready(index: number, thumb: string | undefined): void;
  end(): void;
}

/** "about 20 seconds left", rounded so it doesn't jitter. */
export function timeLeftText(sec: number | null): string | null {
  if (sec === null) return null;
  if (sec < 5) return "almost done";
  if (sec < 60) return `about ${Math.ceil(sec / 5) * 5} seconds left`;
  const min = Math.ceil(sec / 60);
  return `about ${min} minute${min === 1 ? "" : "s"} left`;
}

export function createIntakeStore(flushMs = 200, now: () => number = Date.now): IntakeStore {
  let firstAt = 0; // when the first photo was ready (the wait before it isn't our speed)
  let state: IntakeState | null = null;
  let draft: IntakeState | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const subs = new Set<() => void>();
  const publish = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (draft) {
      const spent = now() - firstAt;
      draft.leftSec = draft.done >= 5 && spent >= 1000 ? ((draft.total - draft.done) * spent) / (draft.done - 1) / 1000 : null;
    }
    state = draft && { ...draft, thumbs: [...draft.thumbs] };
    subs.forEach((f) => f());
  };
  const later = () => { if (!timer) timer = setTimeout(publish, flushMs); };
  return {
    get: () => state,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    begin(total) { draft = { total, done: 0, thumbs: [], leftSec: null }; publish(); },
    setTotal(total) { if (draft) { draft.total = total; publish(); } },
    ready(index, thumb) {
      if (!draft) return;
      if (draft.done++ === 0) firstAt = now();
      draft.thumbs[index] = thumb;
      later();
    },
    end() { draft = null; publish(); },
  };
}

/**
 * Hands out photo numbers to a pick's photos in shot order while they finish
 * out of order. A photo that couldn't be read gets no number, so the ones
 * after it close the gap and no upload can land under another photo's number.
 */
export function createNumberer<T>(start: number, assign: (index: number, item: T) => void) {
  const settled = new Map<number, T | null>();
  let cursor = 0;
  let next = start;
  return (position: number, item: T | null) => {
    settled.set(position, item);
    while (settled.has(cursor)) {
      const it = settled.get(cursor)!;
      settled.delete(cursor++);
      if (it !== null) assign(next++, it);
    }
  };
}

/** What kind of files the phone handed over ("jpeg 190, heic 6"), for App health. */
export function describeFiles(files: ReadonlyArray<{ type: string; size: number }>): { total: number; types: Record<string, number>; avgKb: number } {
  const types: Record<string, number> = {};
  let bytes = 0;
  for (const f of files) {
    const t = (f.type || "unknown").replace(/^image\//, "").toLowerCase();
    types[t] = (types[t] ?? 0) + 1;
    bytes += f.size;
  }
  return { total: files.length, types, avgKb: files.length ? Math.round(bytes / files.length / 1024) : 0 };
}

/** The phone's photo screen closed with nothing after this long: maybe a failed copy, not a change of mind. */
export const LONG_PICK_MS = 45_000;
export const EMPTY_PICK_NOTE =
  "No photos came through. If you tapped the check, your iPhone couldn't copy one of them (often one that's only in iCloud). Check your connection and pick them again.";
export const PICK_TIP = "Big batch? After you tap the check, your iPhone copies every photo before it closes that screen. Tap it once and wait: around 2 minutes for 200 photos, as a rough guess. For more speed, tap Options on that screen, then Format, then Current.";
