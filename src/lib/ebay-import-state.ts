// Automatic-import bookkeeping (state, settings, the "deleted in Listflow"
// list). Light module: no eBay code, safe to use from the recycle bin.
// The import itself is in ebay-auto-import.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureSettingsRow } from "@/lib/settings-row";

export const STEP_BUDGET_MS = 20_000;
export const STEP_MAX_ITEMS = 80;
export const CONCURRENCY = 3;
/** GetItem calls per seller per day for importing (eBay's app-wide call limits). */
export const DAILY_GETITEM_LIMIT = 2_000;
/** Just listed from Listflow? Give the publish a moment to save its own link first. */
export const GRACE_MS = 3 * 60_000;
/** After the first import: a full re-check against eBay's live list this often. */
export const VERIFY_EVERY_MS = 6 * 3600_000;
export const LEASE_MS = 90_000;
export const MAX_FAILURES = 50;
export const MAX_ATTEMPTS = 3;
export const MAX_IGNORED = 5_000;

export interface ImportFailure { listingId: string; title: string; error: string; attempts: number; at: string }

export interface ImportState {
  startedAt: string | null;
  /** First full import finished (everything live is in Listflow, failures aside). */
  backfillDone: boolean;
  doneAt: string | null;
  /** Live on eBay at the last full check (minus items deleted in Listflow). */
  total: number | null;
  /** ... of which linked to a Listflow item. */
  inListflow: number | null;
  /** Listed in the last few minutes; picked up on the next pass. */
  waiting: number;
  lastRunAt: string | null;
  lastFullAt: string | null;
  lastError: string | null;
  importedTotal: number;
  /** Imported since the seller last closed the "N new listings" note. */
  unseen: number;
  unseenSince: string | null;
  failures: ImportFailure[];
  /** Deleted in Listflow while live on eBay: never imported again automatically. */
  ignored: string[];
  day: string | null;
  callsToday: number;
  paused: string | null;
}

export const EMPTY_IMPORT_STATE: ImportState = {
  startedAt: null, backfillDone: false, doneAt: null, total: null, inListflow: null, waiting: 0, lastRunAt: null, lastFullAt: null, lastError: null,
  importedTotal: 0, unseen: 0, unseenSince: null, failures: [], ignored: [], day: null, callsToday: 0, paused: null,
};

const str = (v: unknown) => (typeof v === "string" ? v : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
export const isItemId = (v: unknown): v is string => typeof v === "string" && /^\d{9,15}$/.test(v);

export function parseImportState(raw: unknown): ImportState {
  if (!raw || typeof raw !== "object") return { ...EMPTY_IMPORT_STATE, failures: [], ignored: [] };
  const r = raw as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
  return {
    startedAt: str(r.startedAt),
    backfillDone: r.backfillDone === true,
    doneAt: str(r.doneAt),
    total: n(r.total),
    inListflow: n(r.inListflow),
    waiting: int(r.waiting),
    lastRunAt: str(r.lastRunAt),
    lastFullAt: str(r.lastFullAt),
    lastError: str(r.lastError),
    importedTotal: int(r.importedTotal),
    unseen: int(r.unseen),
    unseenSince: str(r.unseenSince),
    failures: (Array.isArray(r.failures) ? r.failures : [])
      .filter((f): f is ImportFailure => !!f && typeof f === "object" && isItemId((f as ImportFailure).listingId))
      .map((f) => ({ listingId: f.listingId, title: String(f.title ?? ""), error: String(f.error ?? ""), attempts: int(f.attempts), at: String(f.at ?? "") }))
      .slice(0, MAX_FAILURES),
    ignored: (Array.isArray(r.ignored) ? r.ignored : []).filter(isItemId).slice(-MAX_IGNORED),
    day: str(r.day),
    callsToday: int(r.callsToday),
    paused: str(r.paused),
  };
}

/** What the browser sees. */
export interface ImportStatus {
  available: boolean;
  enabled: boolean;
  /** The first import of an existing store is still going. */
  backfilling: boolean;
  total: number | null;
  inListflow: number | null;
  remaining: number;
  unseen: number;
  unseenSince: string | null;
  failures: Array<{ listingId: string; title: string; error: string }>;
  paused: string | null;
  busy?: boolean;
}

export function importStatusView(state: ImportState, enabled: boolean, available = true): ImportStatus {
  const remaining = state.total != null && state.inListflow != null ? Math.max(0, state.total - state.inListflow - blockedFailures(state).length) : 0;
  return {
    available,
    enabled,
    // Never started counts as "going" so the first step runs right away.
    backfilling: enabled && !state.backfillDone && (state.total == null || remaining - state.waiting > 0),
    total: state.total,
    inListflow: state.inListflow,
    remaining,
    unseen: state.unseen,
    unseenSince: state.unseenSince,
    // Only items that keep failing are shown (one blip is retried quietly).
    failures: blockedFailures(state).map(({ listingId, title, error }) => ({ listingId, title, error })),
    paused: state.paused,
  };
}

export const DISABLED_STATUS: ImportStatus = importStatusView(EMPTY_IMPORT_STATE, false, true);

function blockedFailures(state: ImportState): ImportFailure[] {
  return state.failures.filter((f) => f.attempts >= MAX_ATTEMPTS);
}

export interface Candidate { listingId: string; title: string; startTime?: string | null; seenAt?: string | null }

/**
 * Pure: which live listings to import now, in order. Skips anything linked,
 * deleted in Listflow (ignored), failing too often (unless retrying), or
 * listed in the last few minutes (Listflow's own publish links those).
 */
export function pickMissing(cands: Candidate[], linked: Set<string>, ignored: Set<string>, failures: ImportFailure[], now: number, opts: { retry?: boolean } = {}): { todo: Candidate[]; waiting: number; blocked: number } {
  const fail = new Map(failures.map((f) => [f.listingId, f]));
  const seen = new Set<string>();
  const todo: Candidate[] = [];
  let waiting = 0;
  let blocked = 0;
  for (const c of cands) {
    if (!isItemId(c.listingId) || seen.has(c.listingId)) continue;
    seen.add(c.listingId);
    if (linked.has(c.listingId) || ignored.has(c.listingId)) continue;
    const f = fail.get(c.listingId);
    if (f && f.attempts >= MAX_ATTEMPTS && !opts.retry) { blocked++; continue; }
    const t = Date.parse(c.startTime ?? c.seenAt ?? "");
    if (Number.isFinite(t) && now - t < GRACE_MS) { waiting++; continue; }
    todo.push(c);
  }
  return { todo, waiting, blocked };
}

type Db = SupabaseClient;

// ------------------------------------------------------------ settings --

export interface ImportSettings { available: boolean; enabled: boolean; state: ImportState }

/** auto_import_enabled + state (migration 049). Missing columns = unavailable (old banner stays). */
export async function readImportSettings(db: Db, userId: string): Promise<ImportSettings> {
  const r = await db.from("app_settings").select("auto_import_enabled, ebay_import_state").eq("user_id", userId).maybeSingle();
  if (r.error) return { available: false, enabled: false, state: parseImportState(null) };
  const d = r.data as { auto_import_enabled?: boolean | null; ebay_import_state?: unknown } | null;
  // No row: the lease and the state could never be saved -> make it.
  if (!d) await ensureSettingsRow(db as never, userId);
  // Default ON (read-only bookkeeping); only an explicit false turns it off.
  return { available: true, enabled: d?.auto_import_enabled !== false, state: parseImportState(d?.ebay_import_state) };
}

export async function saveImportState(db: Db, userId: string, state: ImportState): Promise<void> {
  await db.from("app_settings").update({ ebay_import_state: state }).eq("user_id", userId);
}

export async function setAutoImport(db: Db, userId: string, enabled: boolean): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await db.from("app_settings").update({ auto_import_enabled: enabled }).eq("user_id", userId).select("user_id");
  if (error) return { ok: false, error: error.message };
  if (!(data as unknown[] | null)?.length) {
    const ins = await db.from("app_settings").upsert({ user_id: userId, auto_import_enabled: enabled }, { onConflict: "user_id" });
    if (ins.error) return { ok: false, error: ins.error.message };
  }
  return { ok: true };
}

/** "12 new listings from eBay imported" closed. */
export async function markImportsSeen(db: Db, userId: string): Promise<ImportState | null> {
  const s = await readImportSettings(db, userId);
  if (!s.available) return null;
  const next = { ...s.state, unseen: 0, unseenSince: null };
  await saveImportState(db, userId, next);
  return next;
}

/** Deleted / restored in Listflow: stop / resume importing these automatically. Best-effort. */
export async function updateIgnoredListings(db: Db, userId: string, add: string[], remove: string[] = []): Promise<void> {
  try {
    const a = add.filter(isItemId);
    const r = new Set(remove.filter(isItemId));
    if (!a.length && !r.size) return;
    const s = await readImportSettings(db, userId);
    if (!s.available) return;
    const set = new Set(s.state.ignored.filter((id) => !r.has(id)));
    for (const id of a) set.add(id);
    const ignored = [...set].slice(-MAX_IGNORED);
    if (ignored.length === s.state.ignored.length && ignored.every((x, i) => x === s.state.ignored[i])) return;
    await saveImportState(db, userId, { ...s.state, ignored });
  } catch {
    // bookkeeping only
  }
}

