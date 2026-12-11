"use client";

// Business → Profit & taxes → "Miles & supplies": a simple log for the
// Taxes export (round-3 upgrade 7). Listflow only; nothing goes to eBay.
import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import type { ExpenseKind, ExpenseSummary } from "@/lib/tax-pack";
import { formatMoney } from "@/lib/format";

const KINDS: Array<{ id: ExpenseKind; label: string }> = [{ id: "mileage", label: "Miles driven" }, { id: "supplies", label: "Supplies" }, { id: "other", label: "Other" }];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export default function ExpensesLog({ thisYear }: { thisYear: number }) {
  const [year, setYear] = useState(thisYear);
  const [d, setD] = useState<ExpenseSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState<ExpenseKind>("mileage");
  const [day, setDay] = useState(today);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (y: number) => {
    try {
      const r = await fetch(`/api/business/expenses?year=${y}`);
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !Array.isArray(j.rows)) { setErr((j && j.error) || "Couldn't load your log."); return; }
      setErr(null);
      setD(j);
    } catch { setErr("Couldn't load your log. Check your connection."); }
  }, []);
  useEffect(() => {
    let live = true;
    fetch(`/api/business/expenses?year=${year}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok || !j || !Array.isArray(j.rows)) { setErr((j && j.error) || "Couldn't load your log."); return; }
        setErr(null);
        setD(j);
      })
      .catch(() => { if (live) setErr("Couldn't load your log. Check your connection."); });
    return () => { live = false; };
  }, [year]);

  async function add() {
    setBusy(true);
    try {
      const body = { kind, spentOn: day, note, ...(kind === "mileage" ? { miles: value } : { amount: value }) };
      const r = await fetch("/api/business/expenses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error ?? "Couldn't save that."); return; }
      setValue("");
      setNote("");
      if (Number(day.slice(0, 4)) !== year) setYear(Number(day.slice(0, 4)));
      else await load(year);
    } finally { setBusy(false); }
  }
  async function remove(id: string) {
    const r = await fetch(`/api/business/expenses?id=${id}`, { method: "DELETE" });
    if (!r.ok) { setErr("Couldn't delete that."); return; }
    await load(year);
  }

  return (
    <section className="card p-3 flex flex-col gap-3 text-sm" data-testid="expenses-log">
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Log trips to buy stock (miles) and supplies like mailers and tape. They go into the Taxes download. Miles use the IRS standard rate for the date.</p>
      <div className="flex flex-wrap gap-2 items-center">
        <select className="input py-1" value={kind} onChange={(e) => setKind(e.target.value as ExpenseKind)} aria-label="Kind">
          {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
        <input className="input py-1" type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} aria-label="Date" />
        <input className="input py-1 w-24" inputMode="decimal" placeholder={kind === "mileage" ? "Miles" : "$ amount"} value={value} onChange={(e) => setValue(e.target.value)} aria-label={kind === "mileage" ? "Miles" : "Amount"} />
        <input className="input py-1 flex-1 min-w-[8rem]" placeholder="Note (optional)" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        <button type="button" className="btn btn-primary text-xs py-1.5 px-3" disabled={busy || !value.trim()} onClick={() => void add()}>Add</button>
      </div>
      {err && <p className="text-xs" style={{ color: "var(--danger)" }}>{err}</p>}
      <div className="flex items-center gap-2">
        <select className="input py-1" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
          {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        {d && <span className="text-xs" style={{ color: "var(--text-secondary)" }}>{d.miles} miles ({formatMoney(d.mileageDeduction)}) · supplies {formatMoney(d.supplies)} · other {formatMoney(d.other)}</span>}
      </div>
      {d && d.rows.length > 0 && (
        <ul className="flex flex-col gap-1">
          {[...d.rows].reverse().slice(0, 30).map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-xs">
              <span className="w-20 flex-none">{r.spentOn}</span>
              <span className="flex-1 truncate">{r.kind === "mileage" ? `${r.miles} miles` : r.kind === "supplies" ? "Supplies" : "Other"}{r.note ? ` · ${r.note}` : ""}</span>
              <span>{formatMoney(r.deduction)}</span>
              <button type="button" aria-label="Delete entry" className="p-1" onClick={() => void remove(r.id)}><Trash2 className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
