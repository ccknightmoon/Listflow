"use client";

// "Price from my own sold history" under the draft editor's price.
// Suggestion only: "Use" fills the price box; nothing is saved.
import { useState } from "react";
import { History, Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import type { OwnSummary } from "@/lib/own-sales-pricing";

interface Props { title: string; brand: string; itemType: string; size: string; onUsePrice: (p: number) => void }

export function OwnSalesView({ summary, onUsePrice }: { summary: OwnSummary | null; onUsePrice: (p: number) => void }) {
  if (!summary) return <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>You haven&apos;t sold anything like this in the last 90 days.</p>;
  return (
    <div className="text-xs mt-1" data-testid="own-sales">
      <p>
        You sold <strong>{summary.count}</strong> like this for <strong>{formatMoney(summary.low)}{summary.high !== summary.low ? `–${formatMoney(summary.high)}` : ""}</strong>
        {summary.avgDaysToSell != null ? ` in ~${summary.avgDaysToSell} days` : ""} (typical {formatMoney(summary.median)}).
      </p>
      <button type="button" className="btn text-xs py-1 px-2 mt-1" onClick={() => onUsePrice(summary.median)}>Use {formatMoney(summary.median)}</button>
      <ul className="mt-1" style={{ color: "var(--text-secondary)" }}>
        {summary.matches.map((m) => <li key={m.listingId + m.soldAt} className="truncate">{formatMoney(m.price)} · {m.title}{m.daysToSell != null ? ` · ${m.daysToSell}d` : ""}</li>)}
      </ul>
    </div>
  );
}

export default function OwnSalesPanel({ title, brand, itemType, size, onUsePrice }: Props) {
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [summary, setSummary] = useState<OwnSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    setState("loading");
    setError(null);
    try {
      const r = await apiFetch<{ summary?: OwnSummary | null; error?: string }>("/api/pricing/own-history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, brand, itemType, size }) });
      if (r.error) throw new Error(r.error);
      setSummary(r.summary ?? null);
      setState("done");
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }
  return (
    <div className="mt-2">
      <button type="button" className="btn text-xs py-1.5 px-2.5" disabled={state === "loading"} onClick={() => void load()}>
        {state === "loading" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <History className="w-3.5 h-3.5" />} What did I sell these for?
      </button>
      {error && <p className="text-xs mt-1" style={{ color: "var(--danger)" }}>{error}</p>}
      {state === "done" && <OwnSalesView summary={summary} onUsePrice={onUsePrice} />}
    </div>
  );
}
