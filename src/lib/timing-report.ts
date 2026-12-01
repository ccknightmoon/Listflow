// Browser side of step timing: buffers durations the browser measures
// (photo upload) and sends them in small batches to /api/timings. Never
// throws, never blocks the upload it measures.
import type { TimingStep } from "@/lib/step-timing";

/** Steps the browser may report (the rest are measured on the server). */
export const CLIENT_STEPS: ReadonlySet<TimingStep> = new Set<TimingStep>(["upload"]);
const MAX_ENTRIES = 50;
const MAX_MS = 15 * 60_000;

export interface ClientTiming { step: TimingStep; ms: number; ok: boolean }

/** Server: validate + fold entries into one average per step (one log row per step per call). */
export function parseClientTimings(body: unknown): { groups: Array<{ step: TimingStep; avgMs: number; maxMs: number; count: number; failed: number }> } | { error: string } {
  const entries = (body as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries) || entries.length === 0) return { error: "entries required" };
  if (entries.length > MAX_ENTRIES) return { error: `at most ${MAX_ENTRIES} entries` };
  const by = new Map<TimingStep, { sum: number; max: number; count: number; failed: number }>();
  for (const e of entries) {
    const o = (e ?? {}) as { step?: unknown; ms?: unknown; ok?: unknown };
    if (typeof o.step !== "string" || !CLIENT_STEPS.has(o.step as TimingStep)) return { error: "unknown step" };
    const ms = Number(o.ms);
    if (!Number.isFinite(ms) || ms < 0 || ms > MAX_MS) continue;
    const g = by.get(o.step as TimingStep) ?? { sum: 0, max: 0, count: 0, failed: 0 };
    g.sum += ms; g.max = Math.max(g.max, ms); g.count++; if (o.ok === false) g.failed++;
    by.set(o.step as TimingStep, g);
  }
  return { groups: [...by.entries()].map(([step, g]) => ({ step, avgMs: Math.round(g.sum / g.count), maxMs: Math.round(g.max), count: g.count, failed: g.failed })) };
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
export function reportTiming(step: TimingStep, ms: number, ok = true): void {
  try {
    if (!CLIENT_STEPS.has(step) || !Number.isFinite(ms)) return;
    buffer.push({ step, ms: Math.round(ms), ok });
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

/** Test helper. */
export function _pendingTimings(): ClientTiming[] {
  return [...buffer];
}
