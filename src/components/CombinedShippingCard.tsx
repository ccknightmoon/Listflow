"use client";

// Settings → Shipping & storage → "Combined shipping" (advisor idea 6).
// Read-only check: do buyers of 2+ items pay shipping once? Fixing it is
// done on eBay (plain steps + eBay's help page); Listflow changes nothing.
import { useEffect, useState } from "react";
import type { CombinedCheck } from "@/lib/combined-shipping";

type Resp = CombinedCheck & { helpUrl: string };

export function CombinedView({ d }: { d: Resp }) {
  const color = d.status === "good" ? "var(--success)" : d.status === "unknown" ? "var(--text-secondary)" : "var(--warning-text)";
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="combined-shipping">
      <p style={{ color }}>{d.message}</p>
      {d.steps.length > 0 && (
        <ol className="list-decimal pl-5 flex flex-col gap-1 text-xs" style={{ color: "var(--text-secondary)" }}>
          {d.steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
      )}
      {d.status !== "good" && <a href={d.helpUrl} target="_blank" rel="noreferrer" className="text-xs underline self-start">eBay help: shipping discounts</a>}
    </div>
  );
}

export default function CombinedShippingCard() {
  const [d, setD] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/ebay/combined-shipping")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok || !j || typeof j.status !== "string") { setErr((j && typeof j.error === "string" && j.error) || "Couldn't check combined shipping."); return; }
        setD(j);
      })
      .catch(() => { if (live) setErr("Couldn't check combined shipping. Check your connection."); });
    return () => { live = false; };
  }, []);
  if (err) return <p className="text-sm">{err}</p>;
  if (!d) return <p className="text-sm">Checking with eBay…</p>;
  return <CombinedView d={d} />;
}
