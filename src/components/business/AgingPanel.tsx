"use client";

// Aging stock board: how long things have been listed, money tied up, why
// an item is stuck (views vs impressions), and what the price-drop ladder
// would do next. Everything here is read-only.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { ageDays, DROP_SKIP_LABELS, stuckHint, type AgeBucket, type planPriceDrops } from "@/lib/aging";
import type { ListingTraffic } from "@/lib/ebay-traffic";

interface AgingResponse { available: boolean; reason?: string; buckets?: AgeBucket[]; plan?: ReturnType<typeof planPriceDrops>; settings?: { enabled: boolean; mode: string } }
interface TrafficResponse { available: boolean; rows: ListingTraffic[]; reason?: string; reconnect?: boolean }

export default function AgingPanel() {
  const [data, setData] = useState<AgingResponse | null>(null);
  const [traffic, setTraffic] = useState<TrafficResponse | null>(null);
  const [open, setOpen] = useState<string | null>("90+");
  const [now] = useState(() => Date.now());

  useEffect(() => {
    apiFetch<AgingResponse>("/api/aging").then(setData, (e: Error) => setData({ available: false, reason: e.message }));
    apiFetch<TrafficResponse>("/api/ebay/traffic").then(setTraffic, () => setTraffic(null));
  }, []);

  if (!data) return <div className="card p-6 flex items-center gap-2 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Loading your live listings…</div>;
  if (!data.available) return <div className="card p-6 text-sm">{data.reason ?? "Not available yet."}</div>;
  const byId = new Map((traffic?.rows ?? []).map((t) => [t.listingId, t]));
  const nextDrop = new Map((data.plan?.drops ?? []).map((d) => [d.listingId, d]));

  return (
    <section className="flex flex-col gap-3" data-testid="aging-panel">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {(data.buckets ?? []).map((b) => (
          <button key={b.id} type="button" onClick={() => setOpen(open === b.id ? null : b.id)} className="card p-3 text-left" aria-expanded={open === b.id}>
            <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>{b.label}</p>
            <p className="text-lg font-medium">{b.count}</p>
            <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>{formatMoney(b.listValue)} listed · {formatMoney(b.costTiedUp)} cost{b.missingCost ? ` (+${b.missingCost} no cost)` : ""}</p>
          </button>
        ))}
      </div>
      {traffic && !traffic.available && traffic.reason && <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>{traffic.reason}</p>}
      {(data.buckets ?? []).filter((b) => b.id === open).map((b) => (
        <div key={b.id} className="card p-3">
          <p className="text-sm font-medium mb-2">{b.label}</p>
          {b.items.length === 0 && <p className="text-xs">Nothing here.</p>}
          <ul className="text-xs">
            {b.items.map((it) => {
              const t = byId.get(it.listingId);
              const age = ageDays(it.listedAt, now);
              const hint = stuckHint(t?.views, t?.impressions, age);
              const drop = nextDrop.get(it.listingId);
              return (
                <li key={it.listingId} className="py-1.5 border-b last:border-0 flex flex-col gap-0.5" style={{ borderColor: "var(--glass-line)" }}>
                  <div className="flex gap-2">
                    <span className="flex-1 truncate">{it.title}</span>
                    <span>{it.price != null ? formatMoney(it.price) : "—"}</span>
                    <span style={{ color: "var(--text-tertiary)" }}>{age}d</span>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11px]" style={{ color: "var(--text-secondary)" }}>
                    {t && <span>{t.impressions ?? "—"} seen in search · {t.views ?? "—"} views{t.ctr != null ? ` · ${t.ctr}% clicked` : ""}</span>}
                    {it.watchCount ? <span>{it.watchCount} watching</span> : null}
                    {hint === "price" && <span style={{ color: "var(--warning, #b45309)" }}>Lots of views, no sale → likely a price problem</span>}
                    {hint === "title" && <span style={{ color: "var(--warning, #b45309)" }}>Few people see it → likely title/photos</span>}
                    {drop && <span>Ladder: next {drop.percent}% → {formatMoney(drop.to)}{drop.limitedBy ? ` (held at ${drop.limitedBy})` : ""}</span>}
                    {it.draftId && <Link className="underline" href={`/drafts/${it.draftId}`}>Open</Link>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {data.plan && (
        <details className="card p-3 text-xs">
          <summary>Price-drop ladder preview: {data.plan.drops.length} would change{data.settings?.enabled ? "" : " (ladder is OFF — turn it on in Settings → Automation)"}</summary>
          <ul className="mt-2">{data.plan.drops.map((d) => <li key={d.listingId}>{d.title}: {formatMoney(d.from)} → {formatMoney(d.to)} ({d.stepDays}-day step, {d.percent}% off {formatMoney(d.basePrice)})</li>)}</ul>
          {data.plan.skipped.filter((s) => s.reason !== "too_new").length > 0 && (
            <ul className="mt-2" style={{ color: "var(--text-tertiary)" }}>{data.plan.skipped.filter((s) => s.reason !== "too_new").map((s) => <li key={s.listingId}>{s.title}: {DROP_SKIP_LABELS[s.reason]}</li>)}</ul>
          )}
        </details>
      )}
    </section>
  );
}
