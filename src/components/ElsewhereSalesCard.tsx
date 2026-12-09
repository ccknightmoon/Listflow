"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { SOLD_ELSEWHERE_LABEL, type SoldElsewherePlace } from "@/lib/sold-elsewhere";

interface Row { id: string; title: string | null; soldAt: string; place: SoldElsewherePlace; price: number | null; cost: number | null }

/** Plan item 24: items marked "Sold on another site" in this period (not in eBay's numbers above). */
export default function ElsewhereSalesCard({ start, end }: { start: number; end: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let live = true;
    apiFetch<{ sales?: Row[] }>(`/api/sales/elsewhere?from=${encodeURIComponent(new Date(start).toISOString())}&to=${encodeURIComponent(new Date(end).toISOString())}`)
      .then((r) => { if (live) setRows(r.sales ?? []); }, () => { if (live) setRows([]); });
    return () => { live = false; };
  }, [start, end]);
  if (!rows?.length) return null;
  const total = rows.reduce((a, r) => a + (r.price ?? 0), 0);
  const profit = rows.reduce((a, r) => a + (r.price != null && r.cost != null ? r.price - r.cost : 0), 0);
  return (
    <div className="card p-4 mb-3" data-testid="elsewhere-sales">
      <p className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>Sold on other sites (not in eBay&apos;s numbers)</p>
      <p className="font-display font-bold text-xl mt-1">{formatMoney(total)} <span className="text-xs font-normal" style={{ color: "var(--text-secondary)" }}>· {rows.length} item{rows.length === 1 ? "" : "s"}{profit ? ` · ${formatMoney(profit)} over cost (before that site's fees)` : ""}</span></p>
      <ul className="mt-2 text-xs flex flex-col gap-1">
        {rows.slice(0, 8).map((r) => (
          <li key={r.id} className="flex gap-2"><span className="flex-1 truncate">{r.title || "Item"}</span><span style={{ color: "var(--text-secondary)" }}>{SOLD_ELSEWHERE_LABEL[r.place] ?? r.place}</span><span className="tabular-nums">{r.price != null ? formatMoney(r.price) : "—"}</span></li>
        ))}
      </ul>
    </div>
  );
}
