"use client";

// Settings → Shipping & storage → "Top Rated Plus check" (advisor #3) and
// "Overseas buyers" (advisor #4). Read-only: shows what eBay has and what's
// missing; any change is made on eBay by the seller. One shared fetch.
import { useEffect, useState } from "react";
import type { InternationalCheck, TopRatedPlusCheck, CheckLine } from "@/lib/policy-check";

type Resp = { topRatedPlus: TopRatedPlusCheck; international: InternationalCheck; eisHelpUrl: string; programUrl: string };

let shared: Promise<Resp | { error: string }> | null = null;
function load(): Promise<Resp | { error: string }> {
  shared ??= fetch("/api/ebay/policy-check")
    .then(async (r) => {
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !j.topRatedPlus) { shared = null; return { error: (j && typeof j.error === "string" && j.error) || "Couldn't check with eBay." }; }
      return j as Resp;
    })
    .catch(() => { shared = null; return { error: "Couldn't check with eBay. Check your connection." }; });
  return shared;
}

function useCheck() {
  const [d, setD] = useState<Resp | { error: string } | null>(null);
  useEffect(() => { let live = true; void load().then((x) => { if (live) setD(x); }); return () => { live = false; }; }, []);
  return d;
}

function Lines({ lines }: { lines: CheckLine[] }) {
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {lines.map((l) => (
        <li key={l.text} style={{ color: l.ok ? "var(--success)" : "var(--warning-text)" }}>{l.ok ? "✓" : "•"} <span style={{ color: "var(--text-primary)" }}>{l.text}</span></li>
      ))}
    </ul>
  );
}

export function TopRatedPlusCard() {
  const d = useCheck();
  if (!d) return <p className="text-sm">Checking with eBay…</p>;
  if ("error" in d) return <p className="text-sm">{d.error}</p>;
  const t = d.topRatedPlus;
  return (
    <div className="flex flex-col gap-2" data-testid="top-rated-plus">
      <p className="text-sm font-medium">{t.meets ? "Your listings meet the Top Rated Plus rules." : "Here's what Top Rated Plus still needs:"}</p>
      <Lines lines={t.lines} />
      {t.costNote && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{t.costNote}</p>}
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        You also need the Top Rated seller level (see Seller level on Home). Policies: {t.policyNames.shipping ?? "?"} / {t.policyNames.returns ?? "?"}. Change them on eBay under Account → Business policies; Listflow changes nothing here.
      </p>
      <a href={d.programUrl} target="_blank" rel="noreferrer" className="text-xs underline self-start">eBay: Top Rated program</a>
    </div>
  );
}

export function OverseasBuyersCard() {
  const d = useCheck();
  if (!d) return <p className="text-sm">Checking with eBay…</p>;
  if ("error" in d) return <p className="text-sm">{d.error}</p>;
  const i = d.international;
  return (
    <div className="flex flex-col gap-2" data-testid="overseas-buyers">
      <Lines lines={i.lines} />
      <p className="text-sm font-medium mt-1">Make sure it&apos;s on</p>
      <ol className="list-decimal pl-5 flex flex-col gap-1 text-xs" style={{ color: "var(--text-secondary)" }}>
        {i.steps.map((s) => <li key={s}>{s}</li>)}
      </ol>
      <a href={d.eisHelpUrl} target="_blank" rel="noreferrer" className="text-xs underline self-start">eBay help: eBay International Shipping</a>
    </div>
  );
}
