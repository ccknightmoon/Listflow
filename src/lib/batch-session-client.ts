"use client";
// No work lost (Dec 2026): browser side of the batch's server copy
// (see batch-session.ts). Writes are throttled (at most one every few
// seconds, never later than that after a change), a failed write is simply
// retried by the next one, and nothing here ever blocks the page.
import { clearBatchRecovery, loadBatchRecovery } from "@/lib/batch-recovery";
import { leftBatch } from "@/lib/left-batch";
import { SESSION_MAX_BYTES, type SessionCard, type SessionSnapshot } from "@/lib/batch-session";

export interface ServerSession {
  id: string;
  state: SessionSnapshot;
  savedAt: string | null;
  heartbeatAt: string | null;
  updatedAt: string;
}

export async function fetchLatestSession(): Promise<ServerSession | null> {
  try {
    const res = await fetch("/api/batch-session", { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { session?: ServerSession | null };
    const s = json.session;
    if (!s || !s.state || typeof s.state !== "object") return null;
    return s;
  } catch {
    return null;
  }
}

export interface TakenOver { batchId: string; photoIds: string[] }
function takenFrom(json: { takenBy?: unknown; takenIds?: unknown }): TakenOver | null {
  return typeof json.takenBy === "string" && json.takenBy ? { batchId: json.takenBy, photoIds: Array.isArray(json.takenIds) ? json.takenIds.filter((x): x is string => typeof x === "string") : [] } : null;
}
/** Did the server take this batch over while the app was closed? null = no, or offline. */
export async function fetchTakenOver(id: string): Promise<TakenOver | null> {
  try {
    const res = await fetch(`/api/batch-session/${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    return res.ok ? takenFrom(await res.json()) : null;
  } catch {
    return null;
  }
}

/** One saved batch by id (opening it from the Batches list). null = closed, gone or offline. */
export async function fetchSessionById(id: string): Promise<ServerSession | null> {
  try {
    const res = await fetch(`/api/batch-session/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { session?: ServerSession | null };
    const s = json.session;
    if (!s || !s.state || typeof s.state !== "object") return null;
    return s;
  } catch {
    return null;
  }
}

/** Every unfinished in-app batch of the last few days, as cards. */
export async function fetchSessionCards(): Promise<SessionCard[]> {
  const res = await fetch("/api/batch-session?list=1", { cache: "no-store" });
  if (!res.ok) throw new Error("Couldn't load your batches right now.");
  const json = (await res.json()) as { sessions?: SessionCard[] };
  return Array.isArray(json.sessions) ? json.sessions : [];
}

export interface SessionPayload {
  state: SessionSnapshot;
  doneKeys: string[];
  step: string;
  itemCount: number;
  savedAt: number;
}

type PutResult = "ok" | "closed" | "fail";
/** Upload links the server already had for photos this phone sent without one, by photo hash. */
export type FilledUrls = Record<string, string>;
const PUT_TIMEOUT_MS = 20_000;
async function put(id: string, body: unknown, keepalive = false, onFilled?: (f: FilledUrls) => void, onTaken?: (t: TakenOver) => void): Promise<PutResult> {
  try {
    const text = JSON.stringify(body);
    if (text.length > SESSION_MAX_BYTES) return "closed"; // too big to keep: the phone's copy still has it
    // A write that never answers (weak signal) is stopped after 20 s and
    // retried, so one stuck write can't hold every later one (Dec 14).
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), PUT_TIMEOUT_MS) : null;
    const res = await fetch(`/api/batch-session/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: text,
      // Browsers cap keepalive bodies at 64 KB: only small writes use it.
      ...(keepalive && text.length < 60_000 ? { keepalive: true } : {}),
      ...(ctl ? { signal: ctl.signal } : {}),
    }).finally(() => { if (timer) clearTimeout(timer); });
    if (!res.ok) return "fail";
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; filled?: FilledUrls; takenBy?: unknown; takenIds?: unknown };
    const taken = json.ok === false ? takenFrom(json) : null;
    if (taken) onTaken?.(taken);
    if (json.filled && typeof json.filled === "object" && onFilled) {
      try { onFilled(json.filled); } catch { /* the copy itself was saved */ }
    }
    // ok:false = the batch was closed elsewhere: nothing to retry.
    return json.ok === false ? "closed" : "ok";
  } catch {
    return "fail";
  }
}

/** Closes a batch. `hide` = taken off the Batches list (else it stays under Completed). */
export function closeSession(id: string, opts: { hide?: boolean } = {}): void {
  void fetch(`/api/batch-session/${id}${opts.hide ? "?hide=1" : ""}`, { method: "DELETE", keepalive: true }).catch(() => {});
}

/** Taken off the Batches list: stop its uploads and clear this phone's copy too, else it comes back on the batch page. */
export async function removeBatch(id: string): Promise<void> {
  leftBatch.drop(id);
  closeSession(id, { hide: true });
  const local = (await loadBatchRecovery().catch(() => null)) as SessionSnapshot | null;
  if (local?.sessionId === id) await clearBatchRecovery().catch(() => {});
}

/** Throttled writer for one batch. */
export function createSessionSync(throttleMs = 3000, onFilled?: (f: FilledUrls) => void, onTaken?: (t: TakenOver) => void) {
  let latest: { id: string; build: () => SessionPayload } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<boolean> | null = null;
  let lastOk = 0;
  const okIds = new Set<string>();

  async function flush(keepalive = false): Promise<boolean> {
    if (timer) { clearTimeout(timer); timer = null; }
    const job = latest;
    latest = null;
    if (!job) return inflight ? inflight : true;
    if (inflight) await inflight.catch(() => false);
    let payload: SessionPayload;
    try {
      payload = job.build();
    } catch {
      return false;
    }
    inflight = put(job.id, payload, keepalive, onFilled, onTaken).then((r) => {
      const ok = r === "ok";
      if (ok) { lastOk = Date.now(); okIds.add(job.id); }
      else if (r === "fail" && !latest) {
        // Offline / server hiccup: try again shortly (or with the next change).
        latest = job;
        if (!timer) timer = setTimeout(() => { timer = null; void flush(); }, 10_000);
      }
      return ok;
    });
    const ok = await inflight;
    inflight = null;
    return ok;
  }

  return {
    /** A change: write within `throttleMs`. */
    schedule(id: string, build: () => SessionPayload) {
      latest = { id, build };
      if (!timer) timer = setTimeout(() => { timer = null; void flush(); }, throttleMs);
    },
    /** Write now (page hidden / before handing items to the server). */
    flush,
    /** "Still here" (and what's finished) without resending the whole copy. */
    heartbeat(id: string, doneKeys: string[]) {
      return put(id, { doneKeys }, true, undefined, onTaken).then((r) => r === "ok");
    },
    /**
     * Before reading the items here: tells the server the photos are sorted.
     * After an "ok" the server can't take the batch over anymore.
     */
    claim(id: string): Promise<PutResult> {
      return put(id, { step: "results" }, true, undefined, onTaken);
    },
    /** Forget anything not yet written (batch discarded). */
    cancel() {
      latest = null;
      if (timer) { clearTimeout(timer); timer = null; }
    },
    get lastOk() { return lastOk; },
    /** The server holds a copy of this batch (backstops may rely on it). */
    written(id: string) { return okIds.has(id); },
  };
}
