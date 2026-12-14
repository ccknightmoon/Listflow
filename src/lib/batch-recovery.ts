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
  storeCategoryChoice?: Record<number, StoreCategoryLite | null>;
  /** Items already on eBay: index -> listing link (absent in older snapshots). */
  listedUrls?: Record<number, string>;
  /** Review queue Approve/Skip choices by draft id (absent in older snapshots). */
  queueDecisions?: Record<string, "approve" | "hold">;
  /** SKU-card code per photo index, read during grouping. */
  skuByPhoto?: Record<number, string>;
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
/** Photos live in their own store, written only when the photo list itself changes. */
const PHOTO_STORE = "photos";
const BATCH_KEY = "active";

// One connection per page. A tab still running older code can block the
// v1 -> v2 upgrade: give up after a few seconds (recovery just starts empty)
// instead of hanging, and close ours when a newer tab needs to upgrade.
let dbPromise: Promise<IDBDatabase> | null = null;
const OPEN_TIMEOUT_MS = 4000;
function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    const timer = setTimeout(() => reject(new Error("Recovery storage is busy in another tab.")), OPEN_TIMEOUT_MS);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      if (!db.objectStoreNames.contains(PHOTO_STORE)) db.createObjectStore(PHOTO_STORE);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    request.onerror = () => { clearTimeout(timer); reject(request.error ?? new Error("Could not open recovery storage.")); };
  });
  dbPromise = p;
  p.catch(() => { if (dbPromise === p) dbPromise = null; });
  return p;
}

function getFrom<T>(db: IDBDatabase, store: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(store, "readonly").objectStore(store).get(BATCH_KEY);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error ?? new Error("Could not load recovery data."));
  });
}

// iPhone Safari can lose Blobs kept in IndexedDB (they come back unreadable
// after the app is closed for a while: Sel's 2 AM batch, Dec 14, 125 photos
// that hadn't uploaded yet were gone by morning). The photo bytes are now
// kept as plain ArrayBuffers, which Safari stores inline, and turned back
// into Blobs on load. Each Blob is copied once (WeakMap), not on every save.
const BLOB_FIELDS = ["blob", "thumbBlob", "originalBlob"] as const;
interface StoredBytes { __bytes: ArrayBuffer; type: string }
const bytesCache = new WeakMap<Blob, ArrayBuffer>();

function isStoredBytes(v: unknown): v is StoredBytes {
  return !!v && typeof v === "object" && (v as StoredBytes).__bytes instanceof ArrayBuffer;
}

async function blobBytes(b: Blob): Promise<ArrayBuffer | null> {
  const hit = bytesCache.get(b);
  if (hit) return hit;
  try {
    const buf = await b.arrayBuffer();
    bytesCache.set(b, buf);
    return buf;
  } catch {
    return null; // already unreadable: keep the Blob as it was
  }
}

/** Photo list -> storable copy with every photo Blob as bytes. */
export async function photosToStorable(photos: unknown[]): Promise<unknown[]> {
  if (typeof Blob === "undefined") return photos;
  return Promise.all(
    photos.map(async (p) => {
      if (!p || typeof p !== "object") return p;
      const out: Record<string, unknown> = { ...(p as Record<string, unknown>) };
      for (const f of BLOB_FIELDS) {
        const v = out[f];
        if (v instanceof Blob) {
          const buf = await blobBytes(v);
          if (buf) out[f] = { __bytes: buf, type: v.type } satisfies StoredBytes;
        }
      }
      return out;
    }),
  );
}

/** Stored photo list -> photos with Blobs again (older saves keep their Blobs). */
export function photosFromStorable(photos: unknown[]): unknown[] {
  if (typeof Blob === "undefined") return photos;
  return photos.map((p) => {
    if (!p || typeof p !== "object") return p;
    const out: Record<string, unknown> = { ...(p as Record<string, unknown>) };
    for (const f of BLOB_FIELDS) {
      const v = out[f];
      if (isStoredBytes(v)) {
        const blob = new Blob([v.__bytes], { type: v.type || "image/jpeg" });
        bytesCache.set(blob, v.__bytes);
        out[f] = blob;
      }
    }
    return out;
  });
}

export async function loadBatchRecovery(): Promise<BatchRecoverySnapshot | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openDatabase();
  const snap = await getFrom<BatchRecoverySnapshot & { photosStored?: boolean }>(db, STORE_NAME);
  if (!snap) return null;
  if (snap.photosStored) {
    const photos = await getFrom<unknown[]>(db, PHOTO_STORE);
    const { photosStored: _stored, ...rest } = snap;
    void _stored;
    return { ...rest, photos: photosFromStorable(photos ?? []) };
  }
  return { ...snap, photos: photosFromStorable(snap.photos ?? []) };
}

// The photo list (with every photo file in it) written last: the 0.75 s
// saves rewrite only the small state unless the photos themselves changed.
let lastPhotos: unknown[] | null = null;

// Saves run one after another, so an older save can never land after a newer one.
let saveChain: Promise<void> = Promise.resolve();
export function saveBatchRecovery(snapshot: BatchRecoverySnapshot): Promise<void> {
  const run = saveChain.then(() => writeBatchRecovery(snapshot));
  saveChain = run.catch(() => {});
  return run;
}

async function writeBatchRecovery(snapshot: BatchRecoverySnapshot): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDatabase();
  const { photos, ...rest } = snapshot;
  const writePhotos = photos !== lastPhotos;
  // Bytes are read before the transaction opens (IndexedDB transactions close on await).
  const storable = writePhotos ? await photosToStorable(photos) : null;
  const stores = writePhotos ? [STORE_NAME, PHOTO_STORE] : [STORE_NAME];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    tx.objectStore(STORE_NAME).put({ ...rest, photos: [], photosStored: true }, BATCH_KEY);
    if (writePhotos) tx.objectStore(PHOTO_STORE).put(storable, BATCH_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save recovery data."));
    tx.onabort = () => reject(tx.error ?? new Error("Could not save recovery data."));
  });
  if (writePhotos) lastPhotos = photos;
}

export function clearBatchRecovery(): Promise<void> {
  const run = saveChain.then(() => clearNow());
  saveChain = run.catch(() => {});
  return run;
}

async function clearNow(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDatabase();
  lastPhotos = null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, PHOTO_STORE], "readwrite");
    tx.objectStore(STORE_NAME).delete(BATCH_KEY);
    tx.objectStore(PHOTO_STORE).delete(BATCH_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not clear recovery data."));
  });
}
