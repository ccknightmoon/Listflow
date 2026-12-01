"use client";

// Business → Sourcing tips (release/v3): what to buy now, from your own sales by month.
import { useEffect, useState } from "react";
import type { SeasonalTip } from "@/lib/seasonal-tips";

export function TipsView({ tips, window, enoughHistory, sales }: { tips: SeasonalTip[]; window: string; enoughHistory: boolean; sales: number }) {
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="sourcing-tips">
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        For {window} (buy 4–8 weeks ahead). {enoughHistory ? `Based on your ${sales} sales.` : `You have ${sales} sales on record so far — tips switch to your own data once there are a few months of sales. Until then, general resale patterns:`}
      </p>
      {tips.length === 0 && <p>Nothing stands out for these months yet.</p>}
      <ul className="flex flex-col gap-1">
        {tips.map((t) => <li key={t.label} className="card p-2">{t.text}</li>)}
      </ul>
    </div>
  );
}

export default function SourcingTipsPanel() {
  const [d, setD] = useState<{ tips: SeasonalTip[]; window: string; enoughHistory: boolean; sales: number } | null>(null);
  useEffect(() => {
    fetch("/api/business/sourcing-tips").then((r) => r.json()).then(setD).catch(() => setD({ tips: [], window: "", enoughHistory: false, sales: 0 }));
  }, []);
  return d ? <TipsView {...d} /> : <p className="text-sm">Looking at your sales by month…</p>;
}
