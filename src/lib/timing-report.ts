// Browser side of step timing: buffers durations the browser measures
// (photo upload) and sends them in small batches to /api/timings. Never
// throws, never blocks the upload it measures.
import type { TimingStep } from "@/lib/step-timing";
import { REVIEW_FIELDS, type ReviewField, type SessionSummary } from "@/lib/session-metrics";

/** Steps the browser may report (the rest are measured on the server). */
export const CLIENT_STEPS: ReadonlySet<TimingStep> = new Set<TimingStep>(["upload", "review"]);
const MAX_ENTRIES = 50;
const MAX_MS = 15 * 60_000;

export interface ClientTiming { step: TimingStep; ms: number; ok: boolean; taps?: number; fields?: ReviewField[] }

export interface ClientTimingGroup {
  step: TimingStep; avgMs: number; maxMs: number; count: number; failed: number;
  /** review only: average taps per item and how often each field was corrected. */
  avgTaps?: number; corrected?: Partial<Record<ReviewField, number>>; itemsCorrected?: number;
}

/** Server: validate + fold entries into one average per step (one log row per step per call). */
export function parseClientTimings(body: unknown): { groups: ClientTimingGroup[] } | { error: string } {
  const entries = (body as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries) || entries.length === 0) return { error: "entries required" };
  if (entries.length > MAX_ENTRIES) return { error: `at most ${MAX_ENTRIES} entries` };
  const by = new Map<TimingStep, { sum: number; max: number; count: number; failed: number; taps: number; corrected: Partial<Record<ReviewField, number>>; itemsCorrected: number }>();
  for (const e of entries) {
    const o = (e ?? {}) as { step?: unknown; ms?: unknown; ok?: unknown; taps?: unknown; fields?: unknown };
    if (typeof o.step !== "string" || !CLIENT_STEPS.has(o.step as TimingStep)) return { error: "unknown step" };
    const ms = Number(o.ms);
    if (!Number.isFinite(ms) || ms < 0 || ms > MAX_MS) continue;
    const g = by.get(o.step as TimingStep) ?? { sum: 0, max: 0, count: 0, failed: 0, taps: 0, corrected: {}, itemsCorrected: 0 };
    g.sum += ms; g.max = Math.max(g.max, ms); g.count++; if (o.ok === false) g.failed++;
    const taps = Number(o.taps);
    if (Number.isFinite(taps) && taps >= 0 && taps < 10_000) g.taps += taps;
    const fields = Array.isArray(o.fields) ? [...new Set(o.fields.filter((f): f is ReviewField => (REVIEW_FIELDS as readonly unknown[]).includes(f)))] : [];
    for (const f of fields) g.corrected[f] = (g.corrected[f] ?? 0) + 1;
    if (fields.length) g.itemsCorrected++;
    by.set(o.step as TimingStep, g);
  }
  return {
    groups: [...by.entries()].map(([step, g]) => ({
      step, avgMs: Math.round(g.sum / g.count), maxMs: Math.round(g.max), count: g.count, failed: g.failed,
      ...(step === "review" ? { avgTaps: Math.round((g.taps / g.count) * 10) / 10, corrected: g.corrected, itemsCorrected: g.itemsCorrected } : {}),
    })),
  };
}

const buffer: ClientTiming[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(keepalive = false) {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buffer.length || typeof fetch === "undefined") return;
  const entries = buffer.splice(0, MAX_ENTRIES);
  void fetch("/api/timings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entries }), keepalive }).catch(() => {});
  if (buffer.length) flush(keepalive);
}

let listening = false;

/** Queue one duration; sent within ~15 s, or right away when the page is hidden. */
export function reportTiming(step: TimingStep, ms: number, ok = true, extra?: { taps?: number; fields?: ReviewField[] }): void {
  try {
    if (!CLIENT_STEPS.has(step) || !Number.isFinite(ms)) return;
    buffer.push({ step, ms: Math.round(ms), ok, ...(extra ?? {}) });
    if (!listening && typeof window !== "undefined") {
      listening = true;
      window.addEventListener("pagehide", () => flush(true));
    }
    if (buffer.length >= MAX_ENTRIES) flush();
    else if (!timer) timer = setTimeout(() => flush(), 15_000);
  } catch {
    /* never break the upload */
  }
}

let sessionTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSession: SessionSummary | null = null;

function sendSession(keepalive: boolean) {
  if (sessionTimer) { clearTimeout(sessionTimer); sessionTimer = null; }
  const s = pendingSession;
  pendingSession = null;
  if (!s || typeof fetch === "undefined") return;
  void fetch("/api/timings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: s }), keepalive }).catch(() => {});
}

/**
 * Send this session's totals (Settings → App health "Last session"). Copies
 * share a sessionId, so sending again after more items is fine; calls are
 * coalesced (one send per ~10 s, or right away with `now`, e.g. page hide).
 */
export function reportSession(s: SessionSummary, now = false): void {
  try {
    if (!s || s.items < 1) return;
    pendingSession = s;
    if (now) return sendSession(true);
    if (!sessionTimer) sessionTimer = setTimeout(() => sendSession(false), 10_000);
  } catch {
    /* never break the listing screen */
  }
}

/** Test helper. */
export function _pendingSession(): SessionSummary | null {
  return pendingSession;
}

/** Test helper. */
export function _pendingTimings(): ClientTiming[] {
  return [...buffer];
}
