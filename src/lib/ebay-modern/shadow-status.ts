// Per-call readiness of the new eBay API, from the shadow comparisons in
// app_events (ebay.shadow.<Call>, written by shadow.ts). Used by auto mode
// (serve modern only once ready) and by GET /api/admin/ebay-shadow (the
// post-push runbook reads it before flipping a call to modern).
import { READ_CALLS, MODERN_READY, readModeFor, type TradingCallName, type ReadMode } from "./mode";

export const SHADOW_PREFIX = "ebay.shadow.";

/** Clean comparisons in a row needed before a call counts as ready. Rare calls need fewer. */
export function cleanRunsNeeded(call: TradingCallName, env: Record<string, string | undefined> = process.env): number {
  const override = Number(env.EBAY_SHADOW_CLEAN_RUNS);
  if (Number.isFinite(override) && override >= 1) return Math.floor(override);
  if (call === "GetUser" || call === "GetStore") return 3;
  if (call === "GetMemberMessages" || call === "GetSellerEvents") return 10;
  return 20;
}

type Row = { created_at?: string; detail?: Record<string, unknown> | null };
const resultOf = (r: Row) => (typeof r.detail?.result === "string" ? (r.detail.result as string) : "");

/** rows newest first. Ready = the newest `need` comparisons were all clean ("skipped" rows don't count either way). */
export function isCallReady(rows: Row[], need: number): boolean {
  const judged = rows.filter((r) => resultOf(r) !== "skipped");
  if (judged.length < need) return false;
  return judged.slice(0, need).every((r) => resultOf(r) === "clean");
}

export interface CallShadowStatus {
  call: TradingCallName;
  mode: ReadMode;
  runs: number;
  clean: number;
  diffs: number;
  modernErrors: number;
  skipped: number;
  cleanInARow: number;
  needed: number;
  ready: boolean;
  firstAt: string | null;
  lastAt: string | null;
  lastProblem: { at: string; result: string; detail: Record<string, unknown> | null } | null;
  /** What the runbook should do next for this call. */
  advice: string;
}

export function summarizeShadow(rowsByCall: Partial<Record<TradingCallName, Row[]>>, env: Record<string, string | undefined> = process.env): CallShadowStatus[] {
  return READ_CALLS.filter((c) => MODERN_READY.has(c)).map((call) => {
    const rows = [...(rowsByCall[call] ?? [])].sort((a, b) => Date.parse(b.created_at ?? "") - Date.parse(a.created_at ?? ""));
    const count = (r: string) => rows.filter((x) => resultOf(x) === r).length;
    const judged = rows.filter((r) => resultOf(r) !== "skipped");
    let inARow = 0;
    for (const r of judged) {
      if (resultOf(r) !== "clean") break;
      inARow++;
    }
    const needed = cleanRunsNeeded(call, env);
    const ready = isCallReady(rows, needed);
    const problem = rows.find((r) => resultOf(r) === "diff" || resultOf(r) === "modern_error");
    const mode = readModeFor(call, env);
    const advice = mode === "modern"
      ? "Already on the new API (Trading is the fallback)."
      : ready
        ? `Ready: set EBAY_API_MODE_${call.toUpperCase()}=modern (or leave EBAY_API_MODE=auto).`
        : !rows.length
          ? mode === "legacy" ? "Not compared yet: set EBAY_API_MODE=shadow." : "Waiting for the first comparison (open the screen that uses it)."
          : problem && resultOf(problem) === "modern_error"
            ? "New API errors: see lastProblem.detail.modernError (missing permission = reconnect eBay; unknown field = fix the query)."
            : `Keep comparing: ${inARow}/${needed} clean in a row.`;
    return {
      call,
      mode,
      runs: rows.length,
      clean: count("clean"),
      diffs: count("diff"),
      modernErrors: count("modern_error"),
      skipped: count("skipped"),
      cleanInARow: inARow,
      needed,
      ready,
      firstAt: rows.at(-1)?.created_at ?? null,
      lastAt: rows[0]?.created_at ?? null,
      lastProblem: problem ? { at: problem.created_at ?? "", result: resultOf(problem), detail: problem.detail ?? null } : null,
      advice,
    };
  });
}
