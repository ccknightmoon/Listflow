"use client";

// Business → Profit & taxes → "Shipping weights" (advisor idea 3).
// Compares what buyers paid for shipping with what the eBay label cost, per
// shipping preset. "Use" changes the preset weight for NEW listings only.
import { useEffect, useState } from "react";
import Link from "next/link";
import { formatOz } from "@/lib/shipping-presets";
import type { WeightReport } from "@/lib/shipping-weights";

type Resp = WeightReport & { enabled: boolean; financesAvailable: boolean };

export function WeightsView({ d, onUse, saving, used }: { d: Resp; onUse: (key: string, oz: number) => void; saving: string | null; used: Set<string> }) {
  if (!d.financesAvailable) return <p className="text-sm">Couldn&apos;t read eBay&apos;s label costs just now. Try again later.</p>;
  if (!d.enabled) return <p className="text-sm">Shipping presets are off. Turn them on in <Link href="/settings?s=shipping&open=shipping-presets" className="underline">Settings → Shipping &amp; storage</Link> to use this.</p>;
  if (!d.rows.length) {
    return (
      <p className="text-sm">
        No one-item sales with an eBay shipping label yet{d.noLabel ? ` (${d.noLabel} sale${d.noLabel === 1 ? "" : "s"} had no eBay label, maybe bought somewhere else)` : ""}. This fills in as you ship with eBay labels.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="shipping-weights">
      <ul className="flex flex-col gap-1">
        {d.rows.map((r) => (
          <li key={r.key} className="card p-2 flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span className="flex-1 font-medium">{r.label}</span>
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>{r.sales} sale{r.sales === 1 ? "" : "s"} · now {formatOz(r.currentOz)}</span>
            </div>
            <p className="text-xs" style={r.verdict === "low" ? { color: "var(--warning-text)" } : { color: "var(--text-secondary)" }}>{r.message}</p>
            {r.suggestedOz !== null && !used.has(r.key) && (
              <button type="button" className="btn text-sm self-start px-3 py-2" disabled={saving === r.key} onClick={() => onUse(r.key, r.suggestedOz!)}>
                {saving === r.key ? "Saving…" : `Use ${formatOz(r.suggestedOz)} for new listings`}
              </button>
            )}
            {used.has(r.key) && <p className="text-xs">Saved. New {r.label.toLowerCase()} listings use the new weight.</p>}
          </li>
        ))}
      </ul>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        Based on one-item orders with an eBay label. Postage doesn&apos;t go up evenly with weight, so a suggestion is a starting point: weigh a packed item if you can. Live listings don&apos;t change.
      </p>
    </div>
  );
}

export default function ShippingWeightsPanel() {
  const [d, setD] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [used, setUsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    fetch("/api/business/shipping-weights")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok || !j || !Array.isArray(j.rows)) { setErr((j && typeof j.error === "string" && j.error) || "Couldn't check shipping weights."); return; }
        setD(j);
      })
      .catch(() => { if (live) setErr("Couldn't check shipping weights. Check your connection."); });
    return () => { live = false; };
  }, []);
  async function use(key: string, oz: number) {
    setSaving(key);
    try {
      const r = await fetch("/api/business/shipping-weights", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, weightOz: oz }) });
      if (!r.ok) { setErr("Couldn't save the weight. Try again."); return; }
      setErr(null);
      setUsed((s) => new Set(s).add(key));
    } catch {
      setErr("Couldn't save the weight. Check your connection.");
    } finally {
      setSaving(null);
    }
  }
  if (!d) return <p className="text-sm" role={err ? "alert" : undefined}>{err ?? "Checking shipping costs…"}</p>;
  return (
    <div className="flex flex-col gap-2">
      {err && <p className="text-sm" role="alert">{err}</p>}
      <WeightsView d={d} onUse={use} saving={saving} used={used} />
    </div>
  );
}
