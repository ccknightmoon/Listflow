// Hands photos picked from the bottom-nav "+" sheet to the page that
// processes them. Module memory survives Next.js client-side navigation,
// which is all this needs: the camera opens inside the user's tap (browsers
// require a gesture), and the destination page picks the files up on mount.
export type PendingTarget = "single" | "batch";

const pending: Partial<Record<PendingTarget, File[]>> = {};

// What the "Adding N photos" strip shows while the batch page is still
// opening, or a note about a pick that brought nothing.
export interface PickStatus { adding: number; note: string | null }
const IDLE: PickStatus = { adding: 0, note: null };
let status: PickStatus = IDLE;
const subs = new Set<() => void>();
function setStatus(next: PickStatus) {
  status = next;
  subs.forEach((f) => f());
}
export const pickStatus = {
  get: () => status,
  server: () => IDLE,
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
};
export function showPickNote(note: string | null): void {
  setStatus({ ...status, note });
}

export function setPendingPhotos(target: PendingTarget, files: File[]): void {
  pending[target] = files.slice();
  if (files.length) setStatus({ adding: files.length, note: null });
}

/** Returns and clears any photos waiting for `target`. */
export function takePendingPhotos(target: PendingTarget): File[] {
  const files = pending[target] ?? [];
  delete pending[target];
  if (status.adding) setStatus({ ...status, adding: 0 });
  return files;
}
