"use client";
// Browser side of the background queue: tiny fetch helpers + the shared
// "is a batch running" poller used by the tray pill and /batches.
import type { BatchProgress } from "./types";

export interface JobsListResponse {
  available: boolean;
  message?: string;
  batches: BatchProgress[];
}

export async function fetchBatches(batchId?: string): Promise<JobsListResponse & { jobs?: JobRow[] }> {
  // A failed request throws (the caller shows "Couldn't load" + Retry and
  // keeps checking); only the server's own answer says "not switched on".
  const res = await fetch(batchId ? `/api/jobs?batchId=${batchId}` : "/api/jobs", { cache: "no-store" });
  if (!res.ok) throw new Error(res.status === 401 ? "You're signed out. Sign in again to see your batches." : "Couldn't load your batches right now.");
  return res.json();
}

/** What a finished server item carries so the batch page can show it as a normal card. */
export interface HandoffCardData {
  analysis?: Record<string, unknown>;
  pricing?: Record<string, unknown> | null;
  photoOrder?: string[];
  cost?: number | null;
  storeCategory?: { id: string; name: string } | null;
}

export interface JobRow {
  id: string;
  batch_id: string;
  item_key: string;
  kind: "group" | "analyze" | "publish" | "price";
  status: "queued" | "running" | "done" | "dead" | "canceled";
  attempts: number;
  max_attempts: number;
  result: { title?: string; thumbnail?: string | null; price?: number; floor?: number | null; sku?: string | null; tagPhoto?: string; skuPhoto?: string; card?: HandoffCardData; autoList?: { scheduled?: boolean } | null; /** The draft is listed or scheduled by now (however it got there). */ listedNow?: boolean; from?: number | null; to?: number; listingId?: string; ready?: boolean; reasons?: string[]; url?: string | null; items?: number } | null;
  draft_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  /** When a queued job may start (auto-list: end of the Undo window). */
  run_after?: string;
}

// Speed: the app-open sweep (/api/jobs/kick + /api/jobs) only matters when
// this device has handed work to the server lately. Remember when it last
// did; otherwise sweep at most every few hours as a safety net.
const JOBS_AT_KEY = "listflow:jobs-at";
const SWEEP_AT_KEY = "listflow:sweep-at";
const RECENT_JOBS_MS = 24 * 60 * 60_000;
const SAFETY_SWEEP_MS = 6 * 60 * 60_000;
function readTs(key: string): number {
  try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
}
export function markJobsStarted(now = Date.now()) {
  try { localStorage.setItem(JOBS_AT_KEY, String(now)); } catch { /* private mode */ }
}
export function markSwept(now = Date.now()) {
  try { localStorage.setItem(SWEEP_AT_KEY, String(now)); } catch { /* private mode */ }
}
/** Has this device handed work to the server queue in the last `days`? */
export function hasRecentServerWork(days = 14, now = Date.now()): boolean {
  return now - readTs(JOBS_AT_KEY) < days * 86_400_000;
}
/** Should opening the app check the server queue? */
export function shouldSweepOnOpen(now = Date.now()): boolean {
  return now - readTs(JOBS_AT_KEY) < RECENT_JOBS_MS || now - readTs(SWEEP_AT_KEY) > SAFETY_SWEEP_MS;
}

async function post(path: string, body: unknown) {
  if (path.startsWith("/api/jobs/") && path !== "/api/jobs/kick") markJobsStarted();
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

export const kickJobs = () => post("/api/jobs/kick", {}).catch(() => null);
export const enqueueItems = (batchId: string, items: { key: string; photoUrls: string[]; sku?: string; skuCards?: boolean; skuPhoto?: string }[]) => post("/api/jobs/enqueue", { batchId, items });

/**
 * Speed plan P2: hand items to the server as the page is being hidden
 * (phone locked / app switched). sendBeacon survives the page going to the
 * background; falls back to a keepalive fetch. Returns whether it was sent.
 */
/**
 * Hand items to the server as the page is hidden. Browsers cap a beacon (and a
 * keepalive fetch) at 64 KB, so items go in chunks under that (Dec 4 hardening:
 * a big batch used to be one oversized beacon that was silently dropped, and
 * its items sat on "Finishing on the server" forever). Returns the keys that
 * were actually handed over; anything else stays on the phone.
 */
export const BEACON_MAX_BYTES = 60_000;
export function beaconChunks<T>(items: T[], wrap: (chunk: T[]) => string, max = BEACON_MAX_BYTES): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  for (const it of items) {
    if (new TextEncoder().encode(wrap([it])).length > max) continue; // one item too big on its own: never sent
    if (cur.length && new TextEncoder().encode(wrap([...cur, it])).length > max) { out.push(cur); cur = []; }
    cur.push(it);
  }
  if (cur.length) out.push(cur);
  return out;
}
export function beaconEnqueue(batchId: string, items: { key: string; photoUrls: string[]; sku?: string; skuCards?: boolean; skuPhoto?: string }[]): string[] {
  markJobsStarted();
  if (!items.length) return [];
  const sent: string[] = [];
  let fetchBudget = BEACON_MAX_BYTES; // keepalive fetches share one 64 KB budget per page
  for (const chunk of beaconChunks(items, (c) => JSON.stringify({ batchId, items: c }))) {
    const body = JSON.stringify({ batchId, items: chunk });
    let ok = false;
    try {
      ok = typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function" && navigator.sendBeacon("/api/jobs/enqueue", new Blob([body], { type: "application/json" }));
    } catch {
      ok = false;
    }
    if (!ok && body.length <= fetchBudget) {
      try {
        void fetch("/api/jobs/enqueue", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
        fetchBudget -= body.length;
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) break; // the browser's queue is full: the rest stay on the phone
    sent.push(...chunk.map((c) => c.key));
  }
  return sent;
}
/** No work lost (Dec 2026): items the page is analysing itself, kept on the server as backstops. */
export const enqueueBackstops = (batchId: string, sessionId: string, items: { key: string; photoUrls: string[]; sku?: string; skuCards?: boolean; skuPhoto?: string }[]) =>
  post("/api/jobs/enqueue", { batchId, items, backstop: { sessionId } });
/** All photos uploaded, not sorted into items yet: the server does it if this page goes quiet. One per batch (its id = the session's). */
export const enqueueGroupBackstop = (sessionId: string) => post("/api/jobs/enqueue", { batchId: sessionId, group: {}, backstop: { sessionId } });
/** cards: read SKU cards on the server (same rules as the screen); times: when each photo was taken. */
export const enqueueGroup = (batchId: string, photoUrls: string[], opts: { cards?: boolean; times?: Array<number | null> | null } = {}) =>
  post("/api/jobs/enqueue", { batchId, group: { photoUrls, ...(opts.cards ? { cards: true } : {}), ...(opts.cards && opts.times ? { times: opts.times } : {}) } });
export const publishReady = (batchId: string, draftIds?: string[], opts: { auto?: boolean; scheduleAt?: string } = {}) => post("/api/jobs/publish-ready", { batchId, ...(draftIds ? { draftIds } : {}), ...(opts.auto ? { auto: true } : {}), ...(opts.scheduleAt ? { scheduleAt: opts.scheduleAt } : {}) });
export const retryJob = (jobId: string) => post("/api/jobs/action", { action: "retry", jobId });
export const cancelBatch = (batchId: string) => post("/api/jobs/action", { action: "cancel", batchId });
/** Speed plan: stop one waiting auto-list (before it reaches eBay). */
export const undoAutoListJob = (jobId: string) => post("/api/jobs/action", { action: "undo", jobId });

/** Shows a system notification if the seller allowed it (best-effort). */
export function notifyDone(body: string) {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Listflow", { body, icon: "/icon-192.png" });
  } catch {
    // Some browsers (iOS outside an installed app) don't allow page notifications.
  }
}
