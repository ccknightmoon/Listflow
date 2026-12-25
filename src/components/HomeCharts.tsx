"use client";

// Home's two charts: what sold each week, and what was listed each day
// against the weekly goal. Each card is one tap target.
import { useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { dayLabels, weekComparison, type WeekBar } from "@/lib/home-charts";
import { fetchPace } from "@/lib/fetch-pace";
import type { Pace } from "@/lib/listing-pace";
import { formatMoney, formatMoneyShort } from "@/lib/format";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { loadSnapshot, saveSnapshot } from "@/lib/persisted-snapshot";

interface Bar { label: string; value: number; shown: string; title: string }

/** Bars on one baseline; the last one (now) is full color, the rest lighter. */
function Bars({ bars }: { bars: Bar[] }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div aria-hidden>
      <div className="flex items-end gap-2 h-[84px] lg:h-36" style={{ borderBottom: "1px solid var(--border)" }}>
        {bars.map((b, i) => {
          const last = i === bars.length - 1;
          return (
            <div key={i} title={b.title} className="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1">
              {b.value > 0 && (
                <span className={`text-xs tabular-nums whitespace-nowrap ${last ? "font-bold" : ""}`} style={{ color: last ? "var(--text-primary)" : "var(--text-secondary)" }}>{b.shown}</span>
              )}
              {/* The number takes 20px; the bar scales inside the rest. */}
              <div className="w-full flex items-end justify-center" style={{ height: b.value > 0 ? `calc((100% - 20px) * ${Math.max(0.05, b.value / max)})` : 2 }}>
                <div className={`h-full w-full rounded-t ${bars.length > 5 ? "max-w-[28px]" : "max-w-[44px] lg:max-w-[96px]"}`} style={{ background: "var(--accent)", opacity: last ? 1 : 0.45 }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex gap-2 mt-1.5">
        {bars.map((b, i) => (
          <span key={i} className="flex-1 min-w-0 text-center text-xs whitespace-nowrap" style={{ color: "var(--text-secondary)" }}>{b.label}</span>
        ))}
      </div>
    </div>
  );
}

const CARD = "card tap d2 stagger block px-4 py-3.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]";

function Head({ title, note }: { title: string; note: string | null }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 mb-3">
      <p className="text-[15px] font-bold">{title}</p>
      {note && <p className="text-[13px]" style={{ color: "var(--text-secondary)" }}>{note}</p>}
    </div>
  );
}

/** Hidden until there's a sale in the last four weeks. */
export function SalesByWeekCard({ weeks }: { weeks: WeekBar[] | null }) {
  if (!weeks || !weeks.some((w) => w.total > 0)) return null;
  const bars = weeks.map((w, i) => {
    const label = i === weeks.length - 1 ? "This week" : new Date(w.start).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return { label, value: w.total, shown: formatMoneyShort(w.total), title: `${label}: ${formatMoney(w.total)}` };
  });
  return (
    <Link href="/sales" className={CARD} data-testid="sales-by-week" aria-label={`Sales by week. ${bars.map((b) => b.title).join(", ")}. Open Sales`}>
      <Head title="Sales by week" note={weekComparison(weeks, formatMoneyShort)} />
      <Bars bars={bars} />
    </Link>
  );
}

const PACE_KEY = "home:listing-pace";

/** Hidden when the weekly goal is 0 (Settings -> Listing speed). */
export function ListingGoalCard({ now }: { now: number }) {
  const [pace, setPace] = useState<Pace | null>(() => getPageCache<Pace>(PACE_KEY) ?? null);

  // The device's last copy first, so the to-do list doesn't move down
  // under the seller's finger when the live numbers arrive.
  useLayoutEffect(() => {
    if (getPageCache<Pace>(PACE_KEY) !== undefined) return;
    const saved = loadSnapshot<Pace>(PACE_KEY, 86_400_000)?.value;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the device's saved copy, before first paint (localStorage can't be read during server rendering)
    if (saved) setPace(saved);
  }, []);
  useEffect(() => {
    fetchPace().then((p) => {
      setPace(p);
      setPageCache(PACE_KEY, p);
      saveSnapshot(PACE_KEY, p, null);
    }, () => {});
  }, []);

  if (!pace || pace.goal <= 0 || pace.days?.length !== 7) return null;
  const labels = dayLabels(now);
  const left = pace.goal - pace.thisWeek;
  const note = left > 0 ? `${left} to go` : "Goal reached";
  return (
    <Link href="/business" className={CARD} data-testid="listing-goal" aria-label={`${pace.thisWeek} of ${pace.goal} listed this week, ${note}. Open Business to change the goal`}>
      <Head title={`${pace.thisWeek} of ${pace.goal} listed this week`} note={note} />
      <Bars bars={pace.days.map((n, i) => ({ label: labels[i], value: n, shown: String(n), title: `${labels[i]}: ${n} listed` }))} />
      <div className="h-2 rounded-full mt-3 overflow-hidden" style={{ background: "var(--glass-line)" }} aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${pace.percent}%`, background: "var(--accent)" }} />
      </div>
    </Link>
  );
}
