import type { StoreCategoryLite } from "@/lib/store-category-match";

export interface BatchRecoverySnapshot {
  step: "upload" | "grouping" | "review" | "results";
  photos: unknown[];
  groups: number[][];
  results: unknown[];
  customPrices: Record<number, string>;
  /** Best Offer floor as typed per item (absent in older snapshots). */
  customFloors?: Record<number, string>;
  customSkus: Record<number, string>;
  draftIds: Record<number, string>;
  // Previously not persisted: a recovered batch silently reverted every
  // item's shipping choice back to the account default (usually Free),
  // with results[i].pricing (already fetched under the ORIGINAL mode)
  // left untouched -- so a recovered item could show a price computed
  // for Calculated/buyer-pays shipping sitting behind a dropdown reset
  // to Free, undercharging for shipping if listed without re-checking
  // every row by hand.
  heavyItems?: Record<number, boolean>;
  shippingCosts?: Record<number, string>;
  shippingModes?: Record<number, string>;
  storeCategoryChoice?: Record<number, StoreCategoryLite | null>;
  /** Items already on eBay: index -> listing link (absent in older snapshots). */
  listedUrls?: Record<number, string>;
  /** Review queue Approve/Skip choices by draft id (absent in older snapshots). */
  queueDecisions?: Record<string, "approve" | "hold">;
  /** What each item cost (typed or haul split); absent in older snapshots (was lost on reload). */
  costs?: Record<number, string>;
  /** No work lost (Dec 2026): server copy bookkeeping, see batch-session.ts. */
  sessionId?: string;
  savedAt?: number;
  serverBatchId?: string | null;
  backstopKeys?: string[];
  handedOff?: number[];
}

// ---- Re-checking a recovered batch against the server (Dec 1, 2026) ----
// A batch saved on the phone is only a hint. Before offering "continue",
// every item that already has a draft row is looked up on the server: an
// item that went live (from here, another screen or the eBay app via
// auto-import) is shown as Listed and never saved over again; a batch with
// nothing left to list is not offered at all.

export interface DraftServerStatus {
  id: string;
  exists: boolean;
  ebayListingId: string | null;
  /** Row version (updated_at) on the server; absent from older servers. */
  updatedAt?: string | null;
}

export interface CheckedRecovery {
  snapshot: BatchRecoverySnapshot;
  /** index -> eBay link, for every item that is on eBay. */
  listed: Record<number, string>;
  /** Items still to finish (analyzed, not on eBay, not deleted elsewhere). */
  unfinished: number;
  /**
   * index -> server row version. Saves from the recovered batch send it, so
   * a stale phone copy can never overwrite edits made on another device
   * (Dec 2026 bug hunt: without it the recovered batch saved blind).
   */
  versions: Record<number, string>;
  /** Items whose draft row is gone on the server (deleted on another device). Never re-saved. */
  removed: number[];
}

/** Pure: server versions + rows deleted elsewhere, by recovered item index. */
export function serverVersions(draftIds: Record<number, string>, statuses: DraftServerStatus[] | null): { versions: Record<number, string>; removed: number[] } {
  const versions: Record<number, string> = {};
  const removed: number[] = [];
  if (!statuses) return { versions, removed };
  const byId = new Map(statuses.map((s) => [s.id, s]));
  for (const [k, id] of Object.entries(draftIds ?? {})) {
    const st = byId.get(id);
    if (!st) continue;
    if (!st.exists) removed.push(Number(k));
    else if (st.updatedAt) versions[Number(k)] = st.updatedAt;
  }
  return { versions, removed: removed.sort((a, b) => a - b) };
}

/** Pure: which recovered items are on eBay, per the server (plus what the snapshot already knew). */
export function listedFromServer(draftIds: Record<number, string>, statuses: DraftServerStatus[], known: Record<number, string> = {}): Record<number, string> {
  const byId = new Map(statuses.map((s) => [s.id, s]));
  const out: Record<number, string> = {};
  for (const [k, id] of Object.entries(draftIds ?? {})) {
    const i = Number(k);
    const st = byId.get(id);
    if (st?.ebayListingId) out[i] = `https://www.ebay.com/itm/${st.ebayListingId}`;
    else if (!st && known[i]) out[i] = known[i]; // not checked (offline): keep what we knew
  }
  return out;
}

/**
 * Pure: items not on eBay yet -- analysed ones, and ones still being
 * analysed when the page died (no work lost, Dec 2026: a batch killed early
 * in analysis used to count as "nothing to finish" and was thrown away).
 */
export function unfinishedCount(results: unknown[], listed: Record<number, unknown>): number {
  return results.filter((r, i) => {
    const x = (r ?? {}) as { error?: unknown; pending?: unknown };
    return !x.error && !(i in listed);
  }).length;
}

/**
 * Pure decision: what to restore. null = nothing worth offering (clear it).
 * A batch still at the upload/grouping step (no results yet) is kept as is.
 */
export function checkRecovery(snapshot: BatchRecoverySnapshot | null, statuses: DraftServerStatus[] | null): CheckedRecovery | null {
  if (!snapshot?.photos?.length) return null;
  const results = Array.isArray(snapshot.results) ? snapshot.results : [];
  const listed = statuses ? listedFromServer(snapshot.draftIds ?? {}, statuses, snapshot.listedUrls ?? {}) : { ...(snapshot.listedUrls ?? {}) };
  const { versions, removed } = serverVersions(snapshot.draftIds ?? {}, statuses);
  if (results.length === 0) return { snapshot, listed, unfinished: 0, versions, removed };
  const gone: Record<number, true> = { ...Object.fromEntries(Object.keys(listed).map((k) => [Number(k), true as const])), ...Object.fromEntries(removed.map((i) => [i, true as const])) };
  const unfinished = unfinishedCount(results, gone);
  if (unfinished === 0) return null;
  return { snapshot, listed, unfinished, versions, removed };
}

const DB_NAME = "listflow-recovery";
const STORE_NAME = "batches";
const BATCH_KEY = "active";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open recovery storage."));
  });
}

export async function loadBatchRecovery(): Promise<BatchRecoverySnapshot | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(BATCH_KEY);
    request.onsuccess = () => resolve((request.result as BatchRecoverySnapshot | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Could not load recovery data."));
  });
}

export async function saveBatchRecovery(snapshot: BatchRecoverySnapshot): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(snapshot, BATCH_KEY);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("Could not save recovery data."));
  });
}

export async function clearBatchRecovery(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).delete(BATCH_KEY);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("Could not clear recovery data."));
  });
}
