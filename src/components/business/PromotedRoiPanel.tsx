"use client";

// Business → Profit & taxes → "Are ads paying?" (round-3 upgrade 6).
// Read-only: ad fees from eBay Finances next to the sales they helped.
import { useEffect, useState } from "react";
import type { RoiSummary } from "@/lib/promoted-roi";

const usd = (x: number) => `$${x.toFixed(2)}`;

export function RoiView({ d }: { d: RoiSummary }) {
  const [all, setAll] = useState(false);
  const list = all ? d.sales : d.sales.slice(0, 8);
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="promoted-roi">
      <p className={d.verdict === "high" ? "font-medium" : ""} style={d.verdict === "high" ? { color: "var(--warning-text)" } : undefined}>{d.message}</p>
      {d.verdict !== "none" && (
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
          Last {d.days} days: {d.salesCount} sales ({usd(d.salesTotal)}){d.adSalesPct !== null ? `, ${d.adSalesPct}% of them through an ad` : ""}. eBay only charges an ad fee when a buyer clicked the ad and bought within 30 days.
        </p>
      )}
      {list.length > 0 && (
        <ul className="flex flex-col gap-1">
          {list.map((s, i) => (
            <li key={`${s.listingId ?? "x"}-${i}`} className="card p-2 flex items-center gap-2">
              <span className="flex-1 truncate">{s.title}</span>
              <span className="text-xs whitespace-nowrap" style={{ color: s.costly ? "var(--warning-text)" : "var(--text-secondary)" }}>
                ad {usd(s.adFee)}{s.saleTotal !== null ? ` of ${usd(s.saleTotal)} (${s.adShare}%)` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {d.sales.length > 8 && <button type="button" className="btn text-xs self-start px-3 py-1" onClick={() => setAll((x) => !x)}>{all ? "Show fewer" : `Show all ${d.sales.length}`}</button>}
    </div>
  );
}

export default function PromotedRoiPanel() {
  const [d, setD] = useState<RoiSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/business/promoted")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok || !j || !Array.isArray(j.sales)) { setErr((j && typeof j.error === "string" && j.error) || "Couldn't check ad fees."); return; }
        setD(j);
      })
      .catch(() => { if (live) setErr("Couldn't check ad fees. Check your connection."); });
    return () => { live = false; };
  }, []);
  if (err) return <p className="text-sm" role="alert">{err}</p>;
  if (!d) return <p className="text-sm">Checking ad fees…</p>;
  return <RoiView d={d} />;
}
