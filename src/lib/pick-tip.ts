// The fastest way through the iPhone's own photo screen, said once BEFORE it
// opens (a web page can't draw over it or speed it up while it's open).
// Safari copies the picked photos one by one, by default turns each HEIC
// photo into a JPEG first, and every extra tap on the check starts the copying
// again next to the first one (WebKit WKFileUploadPanel.mm, bug 325067). The
// photo screen's own Options -> Format -> Current skips the conversion;
// nothing a page can ask for does. Listflow reads HEIC as it is.
const KEY = "listflow:pick-tip-seen";
/** A pick this big that took this long and still came as JPEG: show the tip again. */
export const SLOW_PICK_MS = 60_000;

export const isIPhone = (ua: string) => /iPhone|iPod/.test(ua);

let seenNow = false; // private mode: at most once per app start
export function pickTipDue(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  if (seenNow || !isIPhone(ua)) return false;
  try { return localStorage.getItem(KEY) === null; } catch { return true; }
}
export function pickTipSeen(): void {
  seenNow = true;
  try { localStorage.setItem(KEY, "1"); } catch { /* private mode */ }
}
/** Show it before the next pick again (the last one was lost, empty or slow). */
export function pickTipAgain(): void {
  seenNow = false;
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}
/** The phone converted the photos and it took long: the tip would have helped. */
export function wasSlowConversion(files: ReadonlyArray<{ type: string }>, waitedMs: number | null): boolean {
  return files.length >= 20 && waitedMs !== null && waitedMs >= SLOW_PICK_MS && !files.some((f) => /hei[cf]/i.test(f.type));
}

// The open tip: what to do once the seller taps "Pick my photos".
let next: (() => void) | null = null;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
export const pickTip = {
  get: () => next,
  server: () => null,
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
  open(go: () => void) { next = go; tell(); },
  close() { next = null; tell(); },
};
