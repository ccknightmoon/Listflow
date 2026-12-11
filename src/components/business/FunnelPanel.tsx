"use client";

// Business → Sourcing tips → "Where buyers drop off" (round-3 upgrade 8):
// per category, last 30 days: seen in search, views, sales, asking vs sold.
// Read-only.
import { useEffect, useState } from "react";
import type { FunnelRow, FunnelVerdict } from "@/lib/category-funnel";

const LABEL: Record<FunnelVerdict, string> = { not_seen: "Not seen", not_clicked: "Not clicked", not_bought: "Not bought", selling: "Selling", too_few: "Too early" };
const TONE: Record<FunnelVerdict, string> = { not_seen: "var(--warning-text, #b45309)", not_clicked: "var(--warning-text, #b45309)", not_bought: "var(--warning-text, #b45309)", selling: "var(--success, #15803d)", too_few: "var(--text-secondary)" };
const n = (x: number) => x.toLocaleString("en-US");
const usd = (x: number | null) => (x === null ? "–" : `$${x.toFixed(2)}`);

export function FunnelList({ rows, traffic }: { rows: FunnelRow[]; traffic: boolean }) {
  if (!rows.length) return <p className="text-sm" style={{ color: "var(--text-secondary)" }}>No live items yet.</p>;
  return (
    <ul className="flex flex-col gap-2" data-testid="funnel-list">
      {rows.map((r) => (
        <li key={r.category} className="card p-3 text-sm">
          <div className="flex items-center gap-2">
            <p className="font-medium flex-1 truncate">{r.category}</p>
            <span className="text-xs font-semibold" style={{ color: TONE[r.verdict] }}>{LABEL[r.verdict]}</span>
          </div>
          <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
            {n(r.live)} live
            {traffic && <> · seen {n(r.impressions)} times · {n(r.views)} views{r.ctr !== null ? ` (${r.ctr}% clicked)` : ""}</>}
            {" "}· {r.sales} sold ({r.sellThrough}%)
          </p>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Asking {usd(r.avgAsking)} on average{r.avgSold !== null ? `, sold for ${usd(r.avgSold)}` : ""}.</p>
          <p className="text-xs mt-1">{r.tip}</p>
        </li>
      ))}
    </ul>
  );
}

export default function FunnelPanel() {
  const [d, setD] = useState<{ rows: FunnelRow[]; days: number; traffic: boolean; note?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/business/funnel")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok || !j || !Array.isArray(j.rows)) { setErr((j && typeof j.error === "string" && j.error) || "Couldn't load the category funnel."); return; }
        setD(j);
      })
      .catch(() => { if (live) setErr("Couldn't load the category funnel. Check your connection."); });
    return () => { live = false; };
  }, []);
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">Where buyers drop off</h2>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Last 30 days, by kind of item: how often buyers saw them in search, opened them, and bought. It shows whether a kind doesn&apos;t sell because nobody sees it, or because of the photo or price.</p>
      {err && <p className="text-sm" role="alert">{err}</p>}
      {d?.note && <p className="text-xs">{d.note}</p>}
      {!d && !err ? <p className="text-sm">Loading…</p> : d && <FunnelList rows={d.rows} traffic={d.traffic} />}
    </section>
  );
}
