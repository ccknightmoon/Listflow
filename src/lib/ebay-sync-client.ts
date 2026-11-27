// Browser side of the background eBay sync (see src/lib/ebay-auto-sync.ts).
// One tiny store shared by the app-wide EbaySyncAgent (runs the passes),
// the "Synced with eBay X min ago" indicator and the "not in Listflow"
// alert. When a pass finds changes it fires EBAY_CHANGED_EVENT so open
// screens (Inventory, Home) reload quietly.
import type { SyncState, PassSummary } from "@/lib/ebay-auto-sync";
import type { ImportStatus } from "@/lib/ebay-import-state";

export const EBAY_CHANGED_EVENT = "listflow:ebay-changed";
export const SYNC_EVERY_MS = 5 * 60_000;
const KEY = "listflow:ebay-sync:v1";

export interface ClientSync {
  state: SyncState | null;
  syncing: boolean;
  connected: boolean | null;
  error: string | null;
  /** Automatic import of eBay-app listings (null until known). */
  importStatus: ImportStatus | null;
  /** The status has been read at least once (until then nothing import-related is shown). */
  importLoaded: boolean;
  importing: boolean;
}

let current: ClientSync = { state: null, syncing: false, connected: null, error: null, importStatus: null, importLoaded: false, importing: false };
const listeners = new Set<() => void>();

function emit(next: Partial<ClientSync>) {
  current = { ...current, ...next };
  for (const l of listeners) l();
}

export function subscribeSync(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getSyncSnapshot(): ClientSync {
  return current;
}
const SERVER_SNAPSHOT: ClientSync = { state: null, syncing: false, connected: null, error: null, importStatus: null, importLoaded: false, importing: false };
export function getServerSyncSnapshot(): ClientSync {
  return SERVER_SNAPSHOT;
}

export function loadSavedState(): void {
  if (current.state) return;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) emit({ state: JSON.parse(raw) as SyncState });
  } catch {
    // storage blocked: indicator just starts empty
  }
}

function save(state: SyncState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

let inFlight: Promise<void> | null = null;

/** Run one pass now (the server skips it if one ran < 2 min ago). */
export function syncNow(): Promise<void> {
  if (inFlight) return inFlight;
  emit({ syncing: true });
  inFlight = (async () => {
    try {
      const res = await fetch("/api/ebay/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientState: current.state }) });
      if (res.status === 401) { emit({ syncing: false }); return; }
      const data = (await res.json()) as { connected?: boolean; state?: SyncState; summary?: PassSummary | null; error?: string; skipped?: string; import?: ImportStatus | null; imported?: number };
      if (data.connected === false) { emit({ syncing: false, connected: false, importLoaded: true }); return; }
      if (data.state) save(data.state);
      emit({
        syncing: false,
        connected: true,
        state: data.state ?? current.state,
        error: data.error ?? (data.skipped === "eBay error" ? data.state?.lastError ?? "eBay didn't answer" : null),
        ...("import" in data ? { importStatus: data.import ?? null, importLoaded: true } : {}),
      });
      const changed = data.summary?.changed || (data.imported ?? 0) > 0;
      if (changed && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(EBAY_CHANGED_EVENT, { detail: data.summary ?? { sold: [], ended: [], edited: 0, conflicts: 0, newUnlinked: [], changed: true } }));
      }
      if (current.importStatus?.backfilling) void runImportLoop();
    } catch {
      emit({ syncing: false, error: "offline" });
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export async function dismissUnlinkedItems(listingIds: string[]): Promise<void> {
  if (current.state) {
    const state = { ...current.state, unlinked: current.state.unlinked.filter((u) => !listingIds.includes(u.listingId)) };
    save(state);
    emit({ state });
  }
  await fetch("/api/ebay/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dismiss: listingIds, clientState: current.state }) }).catch(() => {});
}

/** Reload a screen when the background sync saw eBay changes. */
export function onEbayChanged(fn: (s: PassSummary) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<PassSummary>).detail);
  window.addEventListener(EBAY_CHANGED_EVENT, h);
  return () => window.removeEventListener(EBAY_CHANGED_EVENT, h);
}

/** "just now" / "4 min ago" / "2 h ago" / "3 days ago". */
export function syncedAgo(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** Next pass due? (visible tab, every 5 min, or the last one is old). */
export function shouldSync(lastRunAt: string | null | undefined, now = Date.now(), every = SYNC_EVERY_MS): boolean {
  if (!lastRunAt) return true;
  const t = Date.parse(lastRunAt);
  return !Number.isFinite(t) || now - t >= every;
}

// ------------------------------------------------------------- import --

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const IMPORT_STEP_GAP_MS = 1_500;

async function importCall(body: Record<string, unknown>): Promise<{ status?: ImportStatus; connected?: boolean; error?: string; created?: number; linked?: number } | null> {
  try {
    const res = await fetch("/api/ebay/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) return null;
    return (await res.json()) as { status?: ImportStatus; connected?: boolean; error?: string };
  } catch {
    return null;
  }
}

/** Status without touching eBay (app open, Settings). */
export async function loadImportStatus(): Promise<ImportStatus | null> {
  try {
    const res = await fetch("/api/ebay/import", { cache: "no-store" });
    if (!res.ok) { emit({ importLoaded: true }); return null; }
    const data = (await res.json()) as { status?: ImportStatus };
    emit({ importStatus: data.status ?? null, importLoaded: true });
    return data.status ?? null;
  } catch {
    emit({ importLoaded: true });
    return null;
  }
}

let loop: Promise<void> | null = null;

/**
 * The first import of a big store: one batch after another in the
 * background (a small progress line shows; nothing blocks). Stops when
 * done, paused, the tab is hidden, or something goes wrong -- the next
 * sync (or the daily job) carries on from where it stopped.
 */
export function runImportLoop(): Promise<void> {
  if (loop) return loop;
  loop = (async () => {
    emit({ importing: true });
    let imported = 0;
    let busy = 0;
    try {
      for (let i = 0; i < 200; i++) {
        if (typeof document !== "undefined" && document.visibilityState !== "visible") break;
        const r = await importCall({ action: "step" });
        if (!r || r.connected === false || r.error || !r.status) break;
        emit({ importStatus: r.status, importLoaded: true });
        imported += (r.created ?? 0) + (r.linked ?? 0);
        if (r.status.busy) { if (++busy > 6) break; await sleep(5_000); continue; }
        busy = 0;
        if (!r.status.backfilling || r.status.paused) break;
        await sleep(IMPORT_STEP_GAP_MS);
      }
    } finally {
      emit({ importing: false });
      loop = null;
      // One quiet refresh of open screens once the batch run stops.
      if (imported > 0 && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(EBAY_CHANGED_EVENT, { detail: { sold: [], ended: [], edited: 0, conflicts: 0, newUnlinked: [], changed: true } }));
      }
    }
  })();
  return loop;
}

export async function retryImports(): Promise<void> {
  emit({ importing: true });
  const r = await importCall({ action: "retry" });
  if (r?.status) emit({ importStatus: r.status });
  emit({ importing: false });
  if (r?.status?.backfilling) void runImportLoop();
}

export async function markImportsSeenClient(): Promise<void> {
  if (current.importStatus) emit({ importStatus: { ...current.importStatus, unseen: 0, unseenSince: null } });
  const r = await importCall({ action: "seen" });
  if (r?.status) emit({ importStatus: r.status });
}

export async function setAutoImportEnabled(enabled: boolean): Promise<ImportStatus | null> {
  const r = await importCall({ action: "set", enabled });
  if (r?.status) emit({ importStatus: r.status, importLoaded: true });
  if (r?.status?.backfilling) void runImportLoop();
  return r?.status ?? null;
}

/** "Importing your eBay listings… 400 / 1,248" */
export function importProgressLabel(s: Pick<ImportStatus, "inListflow" | "total">): string {
  const fmt = (n: number) => n.toLocaleString("en-US");
  if (s.total == null || s.inListflow == null) return "Importing your eBay listings…";
  return `Importing your eBay listings… ${fmt(Math.min(s.inListflow, s.total))} / ${fmt(s.total)}`;
}
