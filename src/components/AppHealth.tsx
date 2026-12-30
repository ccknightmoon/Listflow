"use client";

// Settings -> App health (Dec 2026): is everything working, in plain English.
// Last eBay sync, auto-import progress, today's self-check (with a one-tap Fix
// for the safe repairs) and the latest problems. Reads Listflow only.
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { fmtDuration, type StepStats } from "@/lib/step-timing";
import { correctedLine, kindsLine, sessionLine, stepsLine, type SessionSummary } from "@/lib/session-metrics";

interface Issue { code: string; level: "error" | "warning"; count: number; text: string; fixable: boolean }
interface Health {
  sync: { lastRunAt: string | null; lastError: string | null; notInListflow: number; pendingEdits: number };
  import: { enabled: boolean; importedTotal: number; remaining: number; backfilling: boolean; lastRunAt: string | null; lastError: string | null; failures: unknown[]; paused: string | null } | null;
  check: { checkedAt: string; issues: Issue[] };
  events: { available: boolean; items: Array<{ at: string; level: string; source: string; text: string }> };
  /** Average step times, last 7 days (null = log not set up). */
  timings?: StepStats[] | null;
  /** Speed plan Phase 0: the newest listing session (null = none yet). */
  lastSession?: (SessionSummary & { at: string }) | null;
  /** eBay calls made for this seller today (UTC day), null = not counted. */
  ebayCallsToday?: number | null;
}

/** "Last session: 18 s/item, 4.5 taps/item" (exported for the render test). */
export function LastSession({ s, now }: { s: (SessionSummary & { at: string }) | null | undefined; now?: number }) {
  const sec = { color: "var(--text-tertiary)" };
  if (!s) return <p className="text-xs" data-testid="last-session" style={sec}>Last session: nothing measured yet — list a batch and check back.</p>;
  return (
    <div className="flex flex-col gap-0.5 text-xs" data-testid="last-session">
      <p><strong>Last session:</strong> {sessionLine(s)} <span style={sec}>({ago(s.startedAt, now)})</span></p>
      <p style={sec}>
        {s.items} item{s.items === 1 ? "" : "s"} ({s.listed} listed{s.saved ? `, ${s.saved} saved for later` : ""}) · {s.taps} taps · your time {fmtDuration(s.activeMs)} of {fmtDuration(s.wallMs)}
      </p>
      <p style={sec}>Fields you corrected: {correctedLine(s.corrected)}{s.itemsCorrected ? ` (on ${s.itemsCorrected} of ${s.items} items)` : ""}</p>
      {stepsLine(s) && <p style={sec}>Per item, by screen: {stepsLine(s)}</p>}
      {kindsLine(s) && <p style={sec}>Review, per item: {kindsLine(s)}</p>}
      {s.readyItems !== undefined && (
        <p style={sec}>Came in Ready to list: {s.readyItems} of {s.items}{s.readyItems ? ` (you still changed ${s.readyCorrected ?? 0})` : ""}</p>
      )}
    </div>
  );
}

/** "How long things take" table (exported for the render test). */
export function StepTimings({ stats }: { stats: StepStats[] | null | undefined }) {
  const sec = { color: "var(--text-tertiary)" };
  if (!stats) return <p className="text-xs" style={sec}>Not recorded yet (database update 050).</p>;
  if (!stats.some((s) => s.count > 0)) return <p className="text-xs" style={sec}>Nothing timed in the last 7 days yet — list a few items and check back.</p>;
  return (
    <table className="text-xs tabular-nums w-full" data-testid="step-timings">
      <thead><tr style={sec}><th className="text-left font-normal">Step</th><th className="text-right font-normal">Average</th><th className="text-right font-normal">Slowest 10%</th><th className="text-right font-normal">Times</th></tr></thead>
      <tbody>
        {stats.map((s) => (
          <tr key={s.step}>
            <td>{s.label}</td>
            <td className="text-right">{fmtDuration(s.avgMs)}</td>
            <td className="text-right">{fmtDuration(s.p90Ms)}</td>
            <td className="text-right">{s.count}{s.failed ? <span style={{ color: "var(--danger, #c0392b)" }}> ({s.failed} failed)</span> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return "never";
  const m = Math.round(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export default function AppHealth() {
  const [h, setH] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);
  const [fixMsg, setFixMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setH(await apiFetch<Health>("/api/app-health"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    apiFetch<Health>("/api/app-health")
      .then((d) => { if (!cancelled) setH(d); })
      .catch((e) => { if (!cancelled) setError((e as Error).message); });
    return () => { cancelled = true; };
  }, []);

  async function fix(code: string) {
    setFixing(code);
    setFixMsg(null);
    try {
      const r = await apiFetch<{ repaired: string[]; failed: string[] }>("/api/app-health", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fix: code }) });
      setFixMsg([...r.repaired, ...r.failed.map((f) => `Couldn't: ${f}`)].join(" ") || "Nothing needed fixing.");
      await load();
    } catch (e) {
      setFixMsg((e as Error).message);
    } finally {
      setFixing(null);
    }
  }

  const sec = { color: "var(--text-secondary)" };
  if (!h) {
    return error ? (
      <div className="flex flex-col gap-2 text-sm">
        <p style={{ color: "var(--danger, #c0392b)" }}>{error}</p>
        <button type="button" className="btn text-sm py-1.5 px-2.5 self-start" onClick={() => void load()}>Retry</button>
      </div>
    ) : <Loader2 className="w-4 h-4 animate-spin" />;
  }
  const issues = h.check.issues;
  const sentryOn = !!process.env.NEXT_PUBLIC_SENTRY_DSN;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <p>
          <strong>Last eBay sync:</strong> {ago(h.sync.lastRunAt)}
          {h.sync.lastError ? <span style={{ color: "var(--danger, #c0392b)" }}> — failed: {h.sync.lastError}</span> : null}
        </p>
        {h.import && (
          <p>
            <strong>Imported from the eBay app:</strong> {h.import.enabled ? `${h.import.importedTotal} so far` : "off"}
            {h.import.enabled && h.import.backfilling && h.import.remaining > 0 ? ` · ${h.import.remaining} still to bring in` : ""}
            {h.import.paused ? ` · paused (${h.import.paused})` : ""}
          </p>
        )}
        {h.sync.pendingEdits > 0 && <p style={sec}>{h.sync.pendingEdits} eBay-app edits waiting to be pulled in (next sync).</p>}
      </div>

      <div className="flex flex-col gap-2">
        {issues.length === 0 ? (
          <p className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" style={{ color: "var(--success, #2e7d32)" }} /> Everything checks out.</p>
        ) : (
          issues.map((i) => (
            <div key={i.code} className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: i.level === "error" ? "var(--danger, #c0392b)" : "var(--warning-text)" }} />
              <span className="flex-1">{i.text}</span>
              {i.fixable && (
                <button type="button" className="btn text-sm py-1 px-2" disabled={fixing !== null} onClick={() => void fix(i.code)}>
                  {fixing === i.code ? <Loader2 className="w-3 h-3 animate-spin" /> : "Fix"}
                </button>
              )}
            </div>
          ))
        )}
        {fixMsg && <p style={sec}>{fixMsg}</p>}
      </div>

      <div className="flex flex-col gap-1">
        <strong>How long things take (last 7 days)</strong>
        <LastSession s={h.lastSession} />
        <StepTimings stats={h.timings} />
        {typeof h.ebayCallsToday === "number" && (
          <p className="text-xs" data-testid="ebay-calls" style={sec}>eBay calls today: {h.ebayCallsToday.toLocaleString()} (eBay allows the app about 5,000 a day for everyone)</p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <strong>Recent problems</strong>
        {!h.events.available ? (
          <p style={sec}>Problem log not set up yet (database update 050).</p>
        ) : h.events.items.length === 0 ? (
          <p style={sec}>None in the last 30 days.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {h.events.items.slice(0, 10).map((e, k) => (
              <li key={k} className="text-xs">
                <span style={sec}>{ago(e.at)} · </span>
                <span style={{ color: e.level === "error" ? "var(--danger, #c0392b)" : undefined }}>{e.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn text-sm py-1.5 px-2.5" disabled={loading} onClick={() => void load()}>
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Check again
        </button>
        <span className="text-xs" style={sec}>Crash reports to Sentry: {sentryOn ? "on" : "off (problems still show here)"}</span>
      </div>
    </div>
  );
}
