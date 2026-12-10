"use client";

// Business → Store profit (release/v3): every eBay sale by month — Listflow
// items, eBay-app imports and older sales — from eBay Finances (exact) minus
// the costs you entered. Sales without a cost are listed, never counted as $0.
import { useEffect, useState } from "react";
import Link from "next/link";
import type { MonthRow } from "@/lib/store-profit";

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;

export function StoreProfitView({ months, total, missing }: { months: MonthRow[]; total: MonthRow; missing: Array<{ title: string; soldAt: string; draftId: string | null; listingId: string; imported: boolean }> }) {
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="store-profit">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="text-left" style={{ color: "var(--text-secondary)" }}><th>Month</th><th>Sales</th><th>eBay costs</th><th>Net</th>{total.otherSales ? <th>Other sites</th> : null}<th>Your costs</th><th>Profit</th><th>Sold</th><th>No cost</th></tr></thead>
          <tbody>
            {[...months, total].map((m) => (
              <tr key={m.month} className={m === total ? "font-medium" : ""}>
                <td>{m === total ? `Total ${m.month}` : m.month}</td><td>{money(m.grossSales)}</td><td>{money(m.ebayCosts)}</td><td>{money(m.netFromEbay)}</td>{total.otherSales ? <td>{money(m.otherSales ?? 0)}</td> : null}<td>{money(-m.cogs)}</td><td>{money(m.profit)}</td><td>{m.itemsSold}</td><td>{m.missingCost || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Money comes from eBay Finances (exact) and includes every sale, also listings made in the eBay app. Profit only subtracts costs you entered. Prep material, not tax advice; the Taxes tab exports the same numbers.</p>
      {missing.length > 0 && (
        <div>
          <p className="font-medium">{total.missingCost} sale{total.missingCost === 1 ? "" : "s"} have no cost yet</p>
          <ul className="text-xs flex flex-col gap-0.5 mt-1">
            {missing.slice(0, 20).map((m) => (
              <li key={m.listingId} className="truncate">
                {m.draftId ? <Link className="underline" href={`/drafts/${m.draftId}`}>{m.title || m.listingId}</Link> : (m.title || m.listingId)} · {m.soldAt.slice(0, 10)}{m.imported ? " · from the eBay app" : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function StoreProfitPanel({ thisYear }: { thisYear: number }) {
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState<{ months: MonthRow[]; total: MonthRow; missing: Array<{ title: string; soldAt: string; draftId: string | null; listingId: string; imported: boolean }> } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    fetch(`/api/business/store-profit?year=${year}`).then((r) => r.json()).then((j) => { if (!off) { if (j.error) setErr(j.error); else { setErr(null); setData(j); } } }).catch(() => !off && setErr("Couldn't load."));
    return () => { off = true; };
  }, [year]);
  return (
    <section className="flex flex-col gap-3">
      <label className="text-xs flex items-center gap-2">Year
        <select className="input py-1 w-24" value={year} onChange={(e) => { setData(null); setYear(Number(e.target.value)); }}>
          {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </label>
      {err ? <p className="text-sm" style={{ color: "var(--danger)" }}>{err}</p> : !data ? <p className="text-sm">Adding up your store…</p> : <StoreProfitView {...data} />}
    </section>
  );
}
