"use client";

// Business → This week (release/v3): what sold, profit, what's stuck, what to
// source more of. Read-only. The optional Monday email/push is in Settings.
import { useEffect, useState } from "react";
import type { WeeklySummary } from "@/lib/weekly-summary";

const money = (n: number | null | undefined) => (n == null ? "—" : `$${n.toFixed(2)}`);

export function WeeklyView({ s }: { s: WeeklySummary }) {
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="weekly">
      <div className="grid grid-cols-3 gap-2">
        <div className="card p-3"><p className="text-xs" style={{ color: "var(--text-secondary)" }}>Sold</p><p className="text-lg font-medium">{s.soldCount}</p></div>
        <div className="card p-3"><p className="text-xs" style={{ color: "var(--text-secondary)" }}>Sales</p><p className="text-lg font-medium">{money(s.revenue)}</p></div>
        <div className="card p-3"><p className="text-xs" style={{ color: "var(--text-secondary)" }}>Profit</p><p className="text-lg font-medium">{money(s.profit)}</p></div>
      </div>
      {s.missingCost > 0 && <p className="text-xs" style={{ color: "var(--warning, #b45309)" }}>{s.missingCost} sale{s.missingCost === 1 ? " has" : "s have"} no cost entered, so profit counts the full sale minus fees for {s.missingCost === 1 ? "it" : "them"}.</p>}
      {s.approximate && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Approximate (from Listflow&apos;s records; connect eBay for exact fees).</p>}
      {s.topSold.length > 0 && (
        <div><p className="font-medium mb-1">What sold</p>
          <ul className="text-xs flex flex-col gap-0.5">{s.topSold.map((t, i) => <li key={i} className="truncate">{t.title} — {money(t.price)}</li>)}</ul></div>
      )}
      <div><p className="font-medium mb-1">Listed 60+ days, not sold: {s.stuckCount}</p>
        <ul className="text-xs flex flex-col gap-0.5">{s.stuck.map((t, i) => <li key={i} className="truncate">{t.title} — {money(t.price)} · {t.days} days</li>)}</ul></div>
      {s.sourceMore.length > 0 && (
        <div><p className="font-medium mb-1">Source more of</p>
          <ul className="text-xs flex flex-col gap-0.5">{s.sourceMore.map((x) => <li key={x.label}>{x.label} — {x.why}</li>)}</ul></div>
      )}
    </div>
  );
}

export default function WeeklyPanel() {
  const [s, setS] = useState<WeeklySummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    fetch("/api/summary/weekly").then((r) => r.json()).then((j) => (j.summary ? setS(j.summary) : setErr(j.error ?? "Couldn't load."))).catch(() => setErr("Couldn't load the last 7 days."));
  }, [tick]);
  if (err) return (
    <div className="text-sm flex items-center gap-3" role="alert">
      <span style={{ color: "var(--danger)" }}>{err}</span>
      <button type="button" className="btn text-xs min-h-[44px] px-3" onClick={() => { setErr(null); setTick((t) => t + 1); }}>Retry</button>
    </div>
  );
  if (!s) return <p className="text-sm">Adding up the last 7 days…</p>;
  return <WeeklyView s={s} />;
}
