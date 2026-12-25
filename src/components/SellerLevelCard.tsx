"use client";

// Round-3 upgrade 4: Business -> Last 7 days -> "Seller level" (Home's to-do
// list only gets a row when a limit is close, src/lib/home-notices.ts). eBay's level now and at the next
// check (the 20th), plus any limit that's close. Hidden when eBay can't be read.
import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, ShieldCheck } from "lucide-react";
import { formatMetric, type StandardsProfile, type StandardsSummary } from "@/lib/seller-standards";

type Answer = { available: boolean; summary?: StandardsSummary; current?: StandardsProfile | null; projected?: StandardsProfile | null };

export default function SellerLevelCard() {
  const [a, setA] = useState<Answer | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    fetch("/api/ebay/seller-standards").then((r) => (r.ok ? r.json() : null)).then((j) => j && setA(j)).catch(() => {});
  }, []);
  if (!a?.available || !a.summary) return null;
  const s = a.summary;
  const color = s.tone === "bad" ? "var(--danger)" : s.tone === "watch" ? "var(--warning, #b45309)" : "var(--success)";
  const metrics = (a.projected?.metrics?.length ? a.projected.metrics : a.current?.metrics) ?? [];
  return (
    <section className="card p-4" data-testid="seller-level">
      <button type="button" className="w-full text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <div className="flex items-center gap-2 mb-1">
          <ShieldCheck className="w-4 h-4" style={{ color }} />
          <p className="text-sm font-medium flex-1">Seller level</p>
          {metrics.length > 0 && (open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />)}
        </div>
        <p className="text-sm">{s.headline}</p>
      </button>
      {s.warnings.map((w) => <p key={w} className="text-xs mt-1" style={{ color }}>{w}</p>)}
      {s.level !== "TOP_RATED" && s.shortfalls.length > 0 && (
        <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
          Top Rated (10% off final value fees and a badge in search) also needs: {s.shortfalls.join("; ")}.
        </p>
      )}
      {open && metrics.length > 0 && (
        <ul className="mt-2 text-xs flex flex-col gap-1" style={{ color: "var(--text-secondary)" }}>
          {metrics.map((m) => (
            <li key={m.key} className="flex justify-between gap-2">
              <span>{m.name}</span>
              <span>{formatMetric(m, m.value)}{m.limit !== null ? ` / ${m.limitKind === "max" ? "max" : "need"} ${formatMetric(m, m.limit)}` : ""}</span>
            </li>
          ))}
          <li className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>From eBay&apos;s seller standards (next check on the 20th). Read-only.</li>
        </ul>
      )}
    </section>
  );
}
