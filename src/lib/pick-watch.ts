// Remembers that the phone's photo screen was opened, on the phone itself, so
// a pick that never arrives leaves a trace (Sel, Dec 23, 2026: two 100-photo
// picks were lost when the phone closed, and nothing anywhere recorded it).
// If the app starts again while a pick was still open, that pick is gone.
const KEY = "listflow:pick-open";
/** Older than this is somebody coming back the next day, not a lost pick. */
export const LOST_PICK_MAX_MS = 6 * 3600_000;
export const LOST_PICK_NOTE =
  "Your last photo pick didn't finish: Listflow was closed before your iPhone handed the photos over, so none were added. They're still in your camera roll. Pick them again and keep the phone open until the photo screen closes by itself.";

export function pickOpened(now = Date.now()): void {
  try { localStorage.setItem(KEY, String(now)); } catch { /* private mode: no trace, nothing else changes */ }
}
/** The photo screen closed (with or without photos). Returns how long it was open. */
export function pickClosed(now = Date.now()): number | null {
  try {
    const at = Number(localStorage.getItem(KEY));
    localStorage.removeItem(KEY);
    return at > 0 && now >= at ? now - at : null;
  } catch {
    return null;
  }
}
/** Call once when the app starts: ms since a pick that never came back, else null. */
export function takeLostPick(now = Date.now()): number | null {
  const ago = pickClosed(now);
  return ago !== null && ago <= LOST_PICK_MAX_MS ? ago : null;
}
