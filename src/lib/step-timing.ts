// How long each step of listing takes, recorded in the app_events log
// (migration 050: code "timing.<step>", level "info", detail {ms, ...}) and
// averaged on Settings → App health. Timing rows never show as problems
// (recentEvents skips them) and are purged with the rest after 30 days.
// Every write is best-effort: timing must never slow down or break a step.
import { logAppEvent, type EventSource } from "@/lib/app-events";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pickLastSession, sessionLine, type SessionSummary } from "@/lib/session-metrics";

export const TIMING_STEPS = ["upload", "grouping", "ai_fill", "ebay_check", "publish", "review"] as const;
export type TimingStep = (typeof TIMING_STEPS)[number];

export const STEP_LABELS: Record<TimingStep, string> = {
  upload: "Photo upload (per photo)",
  grouping: "AI grouping (per call)",
  ai_fill: "AI fill (per item)",
  ebay_check: "Check with eBay",
  publish: "Publish to eBay",
  review: "Your time per item (taps + looking)",
};

export const TIMING_PREFIX = "timing.";
/** Longer than any real step (Vercel max is 60 s per call; uploads retry); anything above is a clock glitch. */
const MAX_MS = 15 * 60_000;

type Db = Pick<SupabaseClient, "from">;

export function isTimingStep(s: unknown): s is TimingStep {
  return typeof s === "string" && (TIMING_STEPS as readonly string[]).includes(s);
}

/** Records one duration. Returns false (never throws) when it can't. */
export async function logStepTiming(db: Db, userId: string, step: TimingStep, ms: number, detail: Record<string, unknown> = {}, source: EventSource = "server"): Promise<boolean> {
  if (!Number.isFinite(ms) || ms < 0 || ms > MAX_MS) return false;
  try {
    return await logAppEvent(db, userId, {
      source,
      level: "info",
      code: `${TIMING_PREFIX}${step}`,
      message: `${STEP_LABELS[step]}: ${(ms / 1000).toFixed(1)}s`,
      detail: { ms: Math.round(ms), ...detail },
    });
  } catch {
    return false;
  }
}

/** Runs `fn` and records how long it took (also when it throws). */
export async function withStepTiming<T>(db: Db | null | undefined, userId: string | null | undefined, step: TimingStep, fn: () => Promise<T>, detail: (r: T | undefined) => Record<string, unknown> = () => ({})): Promise<T> {
  const start = Date.now();
  let result: T | undefined;
  try {
    result = await fn();
    return result;
  } finally {
    if (db && userId) await logStepTiming(db, userId, step, Date.now() - start, { ok: result !== undefined, ...detail(result) });
  }
}

export interface StepStats {
  step: TimingStep;
  label: string;
  count: number;
  avgMs: number | null;
  p50Ms: number | null;
  p90Ms: number | null;
  /** Share of runs that ended in an error (when the row says so). */
  failed: number;
  lastAt: string | null;
}

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : null);

/** Pure: timing rows → per-step averages (every step listed, empty ones with count 0). */
export function summarizeTimings(rows: Array<{ code: string; created_at: string; detail?: Record<string, unknown> | null }>): StepStats[] {
  return TIMING_STEPS.map((step) => {
    const mine = rows.filter((r) => r.code === `${TIMING_PREFIX}${step}`);
    const ms = mine.map((r) => Number(r.detail?.ms)).filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
    return {
      step,
      label: STEP_LABELS[step],
      count: ms.length,
      avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null,
      p50Ms: pct(ms, 50),
      p90Ms: pct(ms, 90),
      failed: mine.filter((r) => r.detail?.ok === false).length,
      lastAt: mine.reduce<string | null>((a, r) => (!a || r.created_at > a ? r.created_at : a), null),
    };
  });
}

/** Last `days` of timings for App health. null = log not available. */
export async function timingStats(db: Db, userId: string, days = 7, now = Date.now()): Promise<StepStats[] | null> {
  try {
    const { data, error } = await db
      .from("app_events")
      .select("code, created_at, detail")
      .eq("user_id", userId)
      .like("code", `${TIMING_PREFIX}%`)
      .gte("created_at", new Date(now - days * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .range(0, 4999);
    if (error) return null;
    return summarizeTimings((data ?? []) as Array<{ code: string; created_at: string; detail?: Record<string, unknown> | null }>);
  } catch {
    return null;
  }
}

/** Speed plan Phase 0: one listing session's totals (src/lib/session-metrics.ts). */
export const SESSION_CODE = `${TIMING_PREFIX}session`;

export async function logSessionSummary(db: Db, userId: string, s: SessionSummary): Promise<boolean> {
  try {
    return await logAppEvent(db, userId, {
      source: "client",
      level: "info",
      code: SESSION_CODE,
      message: `Listing session: ${s.items} items, ${sessionLine(s)}`,
      detail: { ...s } as Record<string, unknown>,
    });
  } catch {
    return false;
  }
}

/** Settings → App health "Last session". null = log not available or nothing finished yet. */
export async function lastSession(db: Db, userId: string, days = 30, now = Date.now()): Promise<(SessionSummary & { at: string }) | null> {
  try {
    const { data, error } = await db
      .from("app_events")
      .select("created_at, detail")
      .eq("user_id", userId)
      .eq("code", SESSION_CODE)
      .gte("created_at", new Date(now - days * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .range(0, 199);
    if (error) return null;
    return pickLastSession((data ?? []) as Array<{ created_at: string; detail?: Record<string, unknown> | null }>);
  } catch {
    return null;
  }
}

/** "1.2s" / "850 ms" / "2m 05s" */
export function fmtDuration(ms: number | null): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`;
}
