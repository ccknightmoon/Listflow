// Is a saved batch really finished? (Dec 23, 2026, Sel: "it should be able to
// tell if it's done or not".) Finished batches kept coming back because the
// only answer was what the phone's copy remembered. Now the server decides,
// from what each draft is NOW. Pure rules; the database side is in
// finished-batches-server.ts. Unsure = not finished: never hide open work.
import { hammingHex } from "@/lib/photo-enhance";
import { itemKey } from "@/lib/batch-session";

/** The parts of a saved batch the check needs. */
export interface OpenBatch {
  id: string;
  created_at: string;
  updated_at: string;
  saved_at: string | null;
  heartbeat_at: string | null;
  step: string | null;
  groups: unknown;
  draftIds: unknown;
  handedOff: unknown;
  serverBatchId: string | null;
  partialPick?: unknown;
}
export interface HandedJob { batch_id: string; item_key: string; draft_id: string | null }

/** Same picture: the fingerprint of the same file is the same, 2 bits allow for rounding. */
const SAME_PHOTO_BITS = 2;
/** Photos that were never sorted are only compared once the batch has been quiet this long. */
export const PHOTO_MATCH_QUIET_MS = 3600_000;

/** Each item's draft: the phone's own, else the one the server made for a handed-off item. */
export function itemDrafts(b: Pick<OpenBatch, "groups" | "draftIds" | "handedOff" | "serverBatchId">, jobs: HandedJob[]): Record<number, string> {
  const out: Record<number, string> = {};
  if (b.draftIds && typeof b.draftIds === "object") {
    for (const [k, v] of Object.entries(b.draftIds)) if (typeof v === "string" && v) out[Number(k)] = v;
  }
  if (b.serverBatchId && Array.isArray(b.handedOff)) {
    for (const i of b.handedOff as number[]) {
      if (out[i]) continue;
      const id = jobs.find((j) => j.batch_id === b.serverBatchId && j.item_key === itemKey(i))?.draft_id;
      if (id) out[i] = id;
    }
  }
  return out;
}

/** Every item has a draft, and every one of those is on eBay, sold, in a lot or deleted. */
export function allItemsDone(groups: unknown, drafts: Record<number, string>, open: ReadonlySet<string>): boolean {
  if (!Array.isArray(groups) || groups.length === 0) return false;
  return groups.every((_, i) => !!drafts[i] && !open.has(drafts[i]));
}

/** Every photo was already used in a batch whose items are all listed (the same photos picked again). */
export function photosAlreadyListed(hashes: Array<string | null | undefined>, listed: readonly string[]): boolean {
  if (hashes.length === 0 || listed.length === 0) return false;
  const exact = new Set(listed);
  return hashes.every((h) => !!h && (exact.has(h) || listed.some((l) => hammingHex(h, l) <= SAME_PHOTO_BITS)));
}

/**
 * Which open batch opens by itself: the newest one, and only when no batch was
 * started after it. An older one that was set aside waits on Batches.
 */
export function batchToOffer<T extends { id: string; created_at: string }>(open: T[], newestCreatedAt: string | null, done: ReadonlySet<string>): T | null {
  const newest = [...open].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!newest || done.has(newest.id)) return null;
  return newestCreatedAt && newest.created_at < newestCreatedAt ? null : newest;
}

/** What the server knows about the batch a phone still holds. */
export interface PhoneBatchCheck {
  state: "open" | "done" | "closed" | "unknown";
  /** When that batch's last copy was saved, or when it was closed (ms). */
  at: number | null;
}

/** The phone's copy is a leftover of a finished or closed batch. Work done on it since then keeps it. */
export function phoneCopyIsOver(check: PhoneBatchCheck | null | undefined, phoneSavedAt: number | undefined): boolean {
  if (!check || (check.state !== "done" && check.state !== "closed")) return false;
  // A few seconds of slack: a last write can land just after closing.
  return check.at !== null && (phoneSavedAt ?? 0) <= check.at + 10_000;
}
