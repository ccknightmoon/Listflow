// SKU card search helpers (Dec 22, Sel: a batch with no SKU photos sat on
// "Finding SKU cards" and never moved on).

/** A plain white 16x16 JPEG: stands in for a photo the phone couldn't make a copy of. The AI sees "not a SKU photo". */
export const BLANK_JPEG_B64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD06iiigD//2Q==";

/**
 * Never waits forever for a picture: tries `first` (sharp copy) for `ms`,
 * then `second` (small copy) for `ms`, then gives the blank stand-in.
 * `failed` is true when neither copy could be made.
 */
export async function boundedImage<T>(
  first: () => Promise<T>,
  second: () => Promise<T>,
  blank: T,
  ms: number,
): Promise<{ image: T; failed: boolean }> {
  const within = (make: () => Promise<T>) =>
    new Promise<T | null>((resolve) => {
      const t = setTimeout(() => resolve(null), ms);
      let p: Promise<T>;
      try { p = make(); } catch { clearTimeout(t); resolve(null); return; }
      p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(null); });
    });
  const a = await within(first);
  if (a !== null) return { image: a, failed: false };
  const b = await within(second);
  if (b !== null) return { image: b, failed: false };
  return { image: blank, failed: true };
}

/** Photos per request once the signal is weak (~50 KB each, so ~0.3 MB a piece). */
export const WEAK_PIECE_PHOTOS = 5;
/** This many pieces in a row that never got through = no usable signal: stop and say so. */
export const DEAD_SIGNAL_PIECES = 2;

/** A small piece back this fast = the signal is fine again. */
export const QUICK_PIECE_MS = 2500;
/** Nothing new checked for this long = tell the seller the signal is weak. */
export const SLOW_SEARCH_MS = 12_000;

/** One search part cut into small pieces, in order, every photo exactly once. */
export function smallPieces(count: number, size = WEAK_PIECE_PHOTOS): Array<{ start: number; count: number }> {
  const out: Array<{ start: number; count: number }> = [];
  for (let start = 0; start < count; start += size) out.push({ start, count: Math.min(size, count - start) });
  return out;
}

/** Progress line for the card search (shows retries, so a weak signal never looks frozen). */
export function cardSearchLine(checked: number, total: number, weak: boolean): string {
  const base = `Finding SKU photos — ${checked} of ${total} photos checked…`;
  return weak ? `${base} Weak signal: sending a few at a time. Keep Listflow open. Wi-Fi is faster.` : base;
}

/**
 * SKUs for a batch with no SKU photos, one per item in order, starting at
 * `start` (numbers only). Numbers already used elsewhere are skipped. Items
 * that already have a SKU keep it. Returns null when `start` isn't a number.
 */
export function numberItems(
  start: string,
  itemCount: number,
  existing: Record<number, string | undefined>,
  taken: Set<string>,
): Record<number, string> | null {
  const s = start.trim();
  if (!/^\d{1,9}$/.test(s)) return null;
  const width = s.length;
  let n = Number(s);
  const used = new Set<string>([...taken, ...Object.values(existing).filter((v): v is string => !!v && !!v.trim()).map((v) => v.trim())]);
  const out: Record<number, string> = {};
  for (let i = 0; i < itemCount; i++) {
    const own = existing[i]?.trim();
    if (own) { out[i] = own; continue; }
    let code = String(n).padStart(width, "0");
    while (used.has(code)) { n++; code = String(n).padStart(width, "0"); }
    out[i] = code;
    used.add(code);
    n++;
  }
  return out;
}

/**
 * The number after the seller's usual run, from their newest SKUs (newest
 * first). Uses the most common number length so one-off numbers (13337 among
 * 18xx) don't win. Null when there's no numeric SKU.
 */
export function nextInRun(newestFirst: Array<string | null | undefined>): string | null {
  const nums = newestFirst.map((v) => (v ?? "").trim()).filter((v) => /^\d{1,9}$/.test(v));
  if (!nums.length) return null;
  const byLen = new Map<number, number>();
  for (const v of nums) byLen.set(v.length, (byLen.get(v.length) ?? 0) + 1);
  const len = [...byLen.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  const max = Math.max(...nums.filter((v) => v.length === len).map(Number));
  return String(max + 1).padStart(len, "0");
}
