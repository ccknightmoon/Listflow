// iPhone photo app (phone-app/): rules shared by its routes and the queue.
// The phone makes the batch id and sends photo n of N straight to storage
// with a signed link; the batch's group job is queued first and waits here
// until every photo is in, so the phone never has to "finish" anything.

/** "app-<batch>-0007.jpg" (test runs: "apptest-…"), numbered in shot order. */
export function photoGroupFile(batchId: string, index: number, test = false): string {
  return `${photoGroupPrefix(batchId, test)}${String(index).padStart(4, "0")}.jpg`;
}
export function photoGroupPrefix(batchId: string, test = false): string {
  return `${test ? "apptest" : "app"}-${batchId}-`;
}

export const MAX_PHONE_PHOTOS = 500; // same as MAX_PHOTOS on the batch page
export const MAX_LINKS_PER_CALL = 100;
/** Room to keep per photo when checking free space (a 1600 px JPEG is well under this). */
export const PHONE_PHOTO_BYTES = 1_000_000;

export interface PhoneBatchRequest { batchId: string; count: number; times: Array<number | null>; need: number[]; test: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePhoneBatch(body: unknown): PhoneBatchRequest | string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.batchId !== "string" || !UUID.test(b.batchId)) return "batchId must be a UUID.";
  const count = b.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_PHONE_PHOTOS) return `Send 1–${MAX_PHONE_PHOTOS} photos.`;
  const need = Array.isArray(b.need) ? [...new Set(b.need)] : [];
  if (need.length > MAX_LINKS_PER_CALL || need.some((n) => !Number.isInteger(n) || (n as number) < 0 || (n as number) >= count)) return `Ask for up to ${MAX_LINKS_PER_CALL} photos of this batch at a time.`;
  const times = Array.isArray(b.times) && b.times.length === count ? b.times.map((t) => (typeof t === "number" && Number.isFinite(t) ? t : null)) : Array<null>(count).fill(null);
  return { batchId: b.batchId.toLowerCase(), count, times, need: need as number[], test: b.test === true };
}

/** Files in storage -> which photos of this batch have really arrived (empty files don't count). */
export function arrivedPhotos(files: Array<{ name: string; size: number; at: number }>, batchId: string, count: number, test: boolean): { have: Set<number>; lastAt: number; bytes: number } {
  const byName = new Map(files.map((f) => [f.name, f]));
  const have = new Set<number>();
  let lastAt = 0, bytes = 0;
  for (let i = 0; i < count; i++) {
    const f = byName.get(photoGroupFile(batchId, i, test));
    if (!f || f.size <= 0) continue;
    have.add(i);
    lastAt = Math.max(lastAt, f.at || 0);
    bytes += f.size;
  }
  return { have, lastAt, bytes };
}

const MIN = 60_000, HOUR = 3_600_000;
/** Nothing new for this long: go on with the photos that did arrive. */
export const PHONE_GIVE_UP_MS = 12 * HOUR;
export type PhoneWait = { do: "run" } | { do: "skip" } | { do: "wait"; ms: number };
export function phoneWait(total: number, have: number, lastAt: number, createdAt: number, now: number): PhoneWait {
  if (have >= total) return { do: "run" };
  const quiet = now - Math.max(lastAt, createdAt);
  if (quiet >= PHONE_GIVE_UP_MS) return { do: have > 0 ? "run" : "skip" };
  return { do: "wait", ms: quiet < 15 * MIN ? MIN : 10 * MIN };
}

/** The waiting job's input once it stops waiting: only the photos that arrived. */
export function withArrived(input: Record<string, unknown>, have: ReadonlySet<number>): Record<string, unknown> {
  const pick = (v: unknown) => (Array.isArray(v) ? v.filter((_, i) => have.has(i)) : []);
  const { phone: _waiting, ...rest } = input;
  void _waiting;
  return { ...rest, photoUrls: pick(input.photoUrls), times: pick(input.times), missingPhotos: (Array.isArray(input.photoUrls) ? input.photoUrls.length : 0) - have.size };
}
