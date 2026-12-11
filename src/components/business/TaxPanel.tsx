"use client";

// Tax-ready export: a CSV for your accountant (Schedule C style summary,
// every eBay money line, cost of goods sold). Not tax advice.
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";

type Summary = Record<string, number>;

export default function TaxPanel({ thisYear }: { thisYear: number }) {
  const [year, setYear] = useState(thisYear);
  const [quarter, setQuarter] = useState<string>("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qs = `year=${year}${quarter ? `&quarter=${quarter}` : ""}`;

  async function preview() {
    setBusy(true);
    setError(null);
    try { setSummary((await apiFetch<{ summary: Summary }>(`/api/business/tax-export?${qs}&format=json`)).summary); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const rows: Array<[string, string]> = [
    ["grossSales", "Gross sales"], ["refunds", "Refunds"], ["ebayFees", "eBay fees"], ["adFees", "Ad fees"],
    ["shippingLabels", "Shipping labels"], ["otherCharges", "Other eBay charges"], ["netFromEbay", "Net from eBay"], ["otherPlatformSales", "Sales on other sites"],
    ["cogs", "Cost of goods sold"], ["profit", "Profit"],
    ["mileageDeduction", "Business miles"], ["supplies", "Supplies"], ["otherExpenses", "Other expenses"], ["profitAfterExpenses", "Profit after expenses"],
  ];
  return (
    <section className="card p-3 flex flex-col gap-3 text-sm" data-testid="tax-panel">
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>A spreadsheet for your accountant: totals, every eBay money line and your item costs. Prep material, not tax advice.</p>
      <div className="flex flex-wrap gap-2 items-center">
        <select className="input py-1" value={year} onChange={(e) => { setYear(Number(e.target.value)); setSummary(null); }}>
          {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <select className="input py-1" value={quarter} onChange={(e) => { setQuarter(e.target.value); setSummary(null); }}>
          <option value="">Whole year</option><option value="1">Q1</option><option value="2">Q2</option><option value="3">Q3</option><option value="4">Q4</option>
        </select>
        <button type="button" className="btn text-xs py-1.5 px-2.5" disabled={busy} onClick={() => void preview()}>{busy ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Show totals</button>
        <a className="btn btn-primary text-xs py-1.5 px-2.5" href={`/api/business/tax-export?${qs}`}><Download className="w-3.5 h-3.5" /> Download CSV</a>
      </div>
      {error && <p className="text-xs" style={{ color: "var(--danger)" }}>{error}</p>}
      {summary && (
        <table className="text-xs w-full max-w-sm">
          <tbody>
            {rows.filter(([k]) => (k !== "otherPlatformSales" || summary[k]) && k in summary).map(([k, label]) => <tr key={k}><td className="py-0.5">{label}</td><td className="text-right">{formatMoney(summary[k] ?? 0)}</td></tr>)}
            <tr><td className="pt-1" colSpan={2} style={{ color: "var(--text-tertiary)" }}>{summary.itemsSold} items sold tracked; {summary.itemsMissingCost} without a cost (add costs in Hauls or the item editor).</td></tr>
            {typeof summary.stockCount === "number" && <tr><td className="pt-1" colSpan={2} style={{ color: "var(--text-tertiary)" }}>Unsold stock at the end of the period: {summary.stockCount} listed items (asking {formatMoney(summary.stockAskingValue ?? 0)}; cost {formatMoney(summary.stockCostValue ?? 0)} for the ones with a cost) and {summary.stockUnlisted ?? 0} drafts not listed. It&apos;s in the download.</td></tr>}
          </tbody>
        </table>
      )}
    </section>
  );
}
