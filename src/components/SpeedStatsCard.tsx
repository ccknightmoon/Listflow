"use client";

// Plan item 29: Business -> Last 7 days -> "Your speed". Hidden until a listing session has
// finished at least one item.
import { useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import type { SpeedStats } from "@/lib/speed-stats";

const secs = (n: number | null) => (n == null ? "—" : n < 60 ? `${n}s` : `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, "0")}s`);

export default function SpeedStatsCard() {
  const [s, setS] = useState<SpeedStats | null>(null);
  useEffect(() => {
    fetch("/api/speed-stats").then((r) => (r.ok ? r.json() : null)).then((j) => j && setS(j)).catch(() => {});
  }, []);
  if (!s?.last) return null;
  const { last, month } = s;
  return (
    <section className="card p-4" data-testid="speed-stats">
      <div className="flex items-center gap-2 mb-2">
        <Gauge className="w-4 h-4" />
        <p className="text-sm font-medium">Your speed</p>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div><p className="text-lg font-semibold">{last.items}</p><p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>items last batch</p></div>
        <div><p className="text-lg font-semibold">{secs(last.secPerItem)}</p><p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>your time per item</p></div>
        <div><p className="text-lg font-semibold">{last.itemsPerHour ?? "—"}</p><p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>items an hour</p></div>
      </div>
      {month && month.sessions > 1 && (
        <p className="text-[11px] mt-2" style={{ color: "var(--text-tertiary)" }}>
          Last 30 days: {month.items} items in {month.sessions} batches · {secs(month.secPerItem)} per item{month.itemsPerHour ? ` · ${month.itemsPerHour} an hour` : ""}
        </p>
      )}
    </section>
  );
}
