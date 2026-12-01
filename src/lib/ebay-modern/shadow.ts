// Safe rollout for the 2027 eBay migration: run the new API next to the old
// one, compare, and only let the new one answer once it has matched.
//
// Read modes (mode.ts readModeFor):
//   shadow  Trading answers. On a sample of calls the new API runs at the
//           same time (bounded by MODERN_TIMEOUT_MS) and the two answers are
//           compared; the outcome is logged to app_events as
//           ebay.shadow.<Call> (clean / diff / modern_error / skipped).
//   auto    like shadow until the last N comparisons for that call and seller
//           were all clean (shadow-status.ts); then the new API answers, still
//           compared on a sample. One difference or error -> back to Trading
//           at once (cache invalidated), and Trading is the fallback on any
//           error, as in modern mode.
//
// Nothing here can change what the seller sees in shadow mode: a modern
// failure, a slow modern call, a comparator crash or a logging failure is
// swallowed. Only the legacy call's own error reaches the caller.
import { readModeFor, type ReadMode, type TradingCallName } from "./mode";
import { isClean, type ParitySection } from "./compare";
import { ModernApiError } from "./graphql";
import { ebayContext } from "@/lib/ebay-request-context";
import { after } from "next/server";

export type ShadowResult = "clean" | "diff" | "modern_error" | "skipped";
export const SHADOW_CODE_PREFIX = "ebay.shadow.";
export const MODERN_TIMEOUT_MS = 10_000;
const DEFAULT_INTERVAL_MS = 120_000;
/** After eBay says "missing permission / sign-in", stop trying that call for a while. */
const AUTH_BACKOFF_MS = 30 * 60_000;

export interface ShadowOutcome {
  call: TradingCallName;
  mode: ReadMode;
  served: "legacy" | "modern";
  result: ShadowResult;
  legacyMs: number;
  modernMs: number | null;
  section?: ParitySection | null;
  modernError?: string;
  modernErrorKind?: string;
}

/** Turns legacy + modern answers into a comparison (null = not comparable, e.g. an error-shaped answer). */
export type Comparator<T> = (legacy: T, modern: T) => ParitySection | null;

export interface ShadowDeps {
  now: () => number;
  userId: () => string | null;
  log: (userId: string, o: ShadowOutcome) => Promise<void>;
  /** auto mode: has this call matched cleanly enough for this seller? */
  ready: (userId: string, call: TradingCallName) => Promise<boolean>;
  /** Forget a cached "ready" (after a difference). */
  invalidate: (userId: string, call: TradingCallName) => void;
  /**
   * Run the comparison after the response is sent (Next's after()). Returns
   * false when that isn't possible (tests, outside a request): then the
   * comparison is awaited inline, still capped at MODERN_TIMEOUT_MS.
   */
  defer?: (fn: () => Promise<void>) => boolean;
  env: Record<string, string | undefined>;
}

const lastSample = new Map<string, number>();
const backoffUntil = new Map<string, number>();

export function _resetShadowState() {
  lastSample.clear();
  backoffUntil.clear();
}

export function sampleIntervalMs(env: Record<string, string | undefined>): number {
  const sec = Number(env.EBAY_SHADOW_INTERVAL_SEC);
  return Number.isFinite(sec) && sec >= 0 ? Math.max(0, sec) * 1000 : DEFAULT_INTERVAL_MS;
}

/** At most one comparison per call + seller per interval (per server instance), and none during an auth backoff. */
export function shouldSample(call: TradingCallName, userId: string | null, now: number, env: Record<string, string | undefined>): boolean {
  const key = `${userId ?? "-"}:${call}`;
  if ((backoffUntil.get(key) ?? 0) > now) return false;
  const last = lastSample.get(key);
  if (last !== undefined && now - last < sampleIntervalMs(env)) return false;
  lastSample.set(key, now);
  return true;
}

function noteAuthBackoff(call: TradingCallName, userId: string | null, now: number) {
  backoffUntil.set(`${userId ?? "-"}:${call}`, now + AUTH_BACKOFF_MS);
}

type Settled<T> = { ok: true; value: T; ms: number } | { ok: false; error: unknown; ms: number };

async function settle<T>(fn: () => Promise<T>, now: () => number, timeoutMs?: number): Promise<Settled<T>> {
  const start = now();
  try {
    const p = fn();
    const value = timeoutMs
      ? await Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new ModernApiError("http", `new API took longer than ${Math.round(timeoutMs / 1000)}s`)), timeoutMs))])
      : await p;
    return { ok: true, value, ms: now() - start };
  } catch (error) {
    return { ok: false, error, ms: now() - start };
  }
}

const errText = (e: unknown) => ((e as Error)?.message ?? String(e)).slice(0, 300);

/** Legacy answer vs modern answer -> outcome (pure apart from the comparator). */
export function judge<T>(compare: Comparator<T>, legacy: T, modern: Settled<T>): { result: ShadowResult; section: ParitySection | null; modernError?: string; modernErrorKind?: string } {
  if (!modern.ok) {
    return { result: "modern_error", section: null, modernError: errText(modern.error), modernErrorKind: modern.error instanceof ModernApiError ? modern.error.kind : "error" };
  }
  let section: ParitySection | null = null;
  try {
    section = compare(legacy, modern.value);
  } catch (e) {
    return { result: "skipped", section: null, modernError: `comparison failed: ${errText(e)}` };
  }
  if (!section) return { result: "skipped", section: null };
  return { result: isClean(section) ? "clean" : "diff", section };
}

/**
 * The read path for shadow/auto modes. `modernWithFallback` is the modern-mode
 * behaviour (new API, Trading on error) used when auto mode is serving modern
 * answers on an un-sampled call.
 */
export async function shadowRead<T>(
  call: TradingCallName,
  mode: "shadow" | "auto",
  modern: () => Promise<T>,
  legacy: () => Promise<T>,
  compare: Comparator<T> | undefined,
  modernWithFallback: () => Promise<T>,
  deps: ShadowDeps,
): Promise<T> {
  const userId = deps.userId();
  let serveModern = false;
  if (mode === "auto" && userId) {
    try {
      serveModern = await deps.ready(userId, call);
    } catch {
      serveModern = false;
    }
  }
  const sample = !!compare && shouldSample(call, userId, deps.now(), deps.env);
  if (!sample) return serveModern ? modernWithFallback() : legacy();

  const lp = settle(legacy, deps.now);
  const mp = settle(modern, deps.now, MODERN_TIMEOUT_MS);

  // Shadow / not-yet-ready auto: the seller gets Trading's answer as soon as it's
  // there; the new API's answer is compared after the response (never slower).
  if (!serveModern && deps.defer) {
    const l0 = await lp;
    const deferred = deps.defer(async () => {
      const m0 = await mp;
      if (l0.ok) await compareAndLog(call, mode, "legacy", l0, m0, compare!, userId, deps);
    });
    if (deferred) {
      if (l0.ok) return l0.value;
      throw l0.error;
    }
  }
  const [l, m] = await Promise.all([lp, mp]);

  // What the seller gets: exactly what they'd get without the comparison.
  let served: "legacy" | "modern" = "legacy";
  let answer: Settled<T> = l;
  if (serveModern && m.ok) {
    served = "modern";
    answer = m;
  }

  if (l.ok) {
    const j = judge(compare!, l.value, m);
    if (j.modernErrorKind === "auth" || j.modernErrorKind === "scope") noteAuthBackoff(call, userId, deps.now());
    if (j.result !== "clean" && userId) deps.invalidate(userId, call);
    // A difference while serving modern: hand back Trading's answer this time too.
    if (served === "modern" && j.result === "diff") {
      served = "legacy";
      answer = l;
    }
    if (userId) {
      const outcome: ShadowOutcome = { call, mode, served, result: j.result, legacyMs: l.ms, modernMs: m.ms, section: j.section, ...(j.modernError ? { modernError: j.modernError } : {}), ...(j.modernErrorKind ? { modernErrorKind: j.modernErrorKind } : {}) };
      try {
        await deps.log(userId, outcome);
      } catch {
        // logging must never break a read
      }
    }
  }

  if (answer.ok) return answer.value;
  // Legacy failed and modern wasn't serving: same error as today.
  throw answer.error;
}

async function compareAndLog<T>(call: TradingCallName, mode: "shadow" | "auto", served: "legacy" | "modern", l: Settled<T> & { ok: true }, m: Settled<T>, compare: Comparator<T>, userId: string | null, deps: ShadowDeps): Promise<ShadowResult> {
  const j = judge(compare, l.value, m);
  if (j.modernErrorKind === "auth" || j.modernErrorKind === "scope") noteAuthBackoff(call, userId, deps.now());
  if (j.result !== "clean" && userId) deps.invalidate(userId, call);
  if (userId) {
    try {
      await deps.log(userId, { call, mode, served, result: j.result, legacyMs: l.ms, modernMs: m.ms, section: j.section, ...(j.modernError ? { modernError: j.modernError } : {}), ...(j.modernErrorKind ? { modernErrorKind: j.modernErrorKind } : {}) });
    } catch {
      // logging must never break a read
    }
  }
  return j.result;
}

/** Short plain-English line for the log. */
export function outcomeMessage(o: ShadowOutcome): string {
  const s = o.section;
  switch (o.result) {
    case "clean":
      return `${o.call}: old and new eBay API match${s?.legacyCount != null ? ` (${s.legacyCount} records)` : ""}`;
    case "diff": {
      const n = (s?.mismatches.length ?? 0) + (s?.onlyLegacy.length ?? 0) + (s?.onlyModern.length ?? 0);
      return `${o.call}: ${n} difference${n === 1 ? "" : "s"} between old and new eBay API`;
    }
    case "modern_error":
      return `${o.call}: new eBay API failed (${o.modernErrorKind ?? "error"}): ${o.modernError ?? ""}`;
    default:
      return `${o.call}: not compared${o.modernError ? ` (${o.modernError})` : ""}`;
  }
}

const trim = (v: unknown) => {
  const t = typeof v === "string" ? v : JSON.stringify(v ?? null);
  return t && t.length > 80 ? `${t.slice(0, 79)}…` : t;
};

/** app_events detail (kept small: 5 of each list, values cut to 80 chars). */
export function outcomeDetail(o: ShadowOutcome): Record<string, unknown> {
  const s = o.section;
  return {
    result: o.result,
    mode: o.mode,
    served: o.served,
    legacyMs: Math.round(o.legacyMs),
    modernMs: o.modernMs == null ? null : Math.round(o.modernMs),
    ...(s ? { legacyCount: s.legacyCount, modernCount: s.modernCount } : {}),
    ...(s?.onlyLegacy.length ? { onlyLegacy: s.onlyLegacy.slice(0, 5) } : {}),
    ...(s?.onlyModern.length ? { onlyModern: s.onlyModern.slice(0, 5) } : {}),
    ...(s?.mismatches.length ? { mismatches: s.mismatches.slice(0, 5).map((x) => ({ id: x.id, field: x.field, legacy: trim(x.legacy), modern: trim(x.modern) })) } : {}),
    ...(o.modernError ? { modernError: o.modernError.slice(0, 300) } : {}),
  };
}

// ---------------- default deps (service client, per-process cache) ----------------

const readyCache = new Map<string, { ready: boolean; at: number }>();
const READY_TTL_MS = 10 * 60_000;

async function defaultLog(userId: string, o: ShadowOutcome) {
  const { getServiceClient } = await import("@/lib/supabase-service");
  const { logAppEvent } = await import("@/lib/app-events");
  await logAppEvent(getServiceClient(), userId, {
    source: "server",
    level: o.result === "clean" || o.result === "skipped" ? "info" : "warning",
    code: `${SHADOW_CODE_PREFIX}${o.call}`,
    message: outcomeMessage(o),
    detail: outcomeDetail(o),
  });
}

async function defaultReady(userId: string, call: TradingCallName): Promise<boolean> {
  const key = `${userId}:${call}`;
  const hit = readyCache.get(key);
  if (hit && Date.now() - hit.at < READY_TTL_MS) return hit.ready;
  const { getServiceClient } = await import("@/lib/supabase-service");
  const { cleanRunsNeeded, isCallReady } = await import("./shadow-status");
  const need = cleanRunsNeeded(call);
  const { data, error } = await getServiceClient()
    .from("app_events")
    .select("created_at, detail")
    .eq("user_id", userId)
    .eq("code", `${SHADOW_CODE_PREFIX}${call}`)
    .order("created_at", { ascending: false })
    .range(0, need - 1);
  const ready = !error && isCallReady((data ?? []) as Array<{ detail?: Record<string, unknown> | null }>, need);
  readyCache.set(key, { ready, at: Date.now() });
  return ready;
}

export const DEFAULT_SHADOW_DEPS: ShadowDeps = {
  now: () => Date.now(),
  userId: () => ebayContext.getStore()?.userId ?? null,
  log: defaultLog,
  ready: defaultReady,
  invalidate: (userId, call) => readyCache.set(`${userId}:${call}`, { ready: false, at: Date.now() }),
  defer: (fn) => {
    try {
      after(fn);
      return true;
    } catch {
      return false; // outside a request scope
    }
  },
  get env() {
    return process.env;
  },
};

export { readModeFor };
