// The two charts on Home: sales by week and listings per day. Pure, browser-safe.
import type { BucketableSale } from "@/lib/sales-buckets";

export interface WeekBar {
  /** Local midnight the week starts on. */
  start: number;
  total: number;
}

/**
 * Whole local days, 7 at a time, ending today: the last bar is exactly the
 * "Last 7 days" period (home-week.ts lastSevenDays). `current` replaces that
 * bar's total with the number shown above the chart, so the two always agree.
 */
export function salesByWeek(sales: BucketableSale[], nowMs: number, current: number | null, weeks = 4): WeekBar[] {
  const d = new Date(nowMs);
  // Date parts, not 7 x 24 h: a clock change must not move a week's edge.
  const edge = (daysAgo: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysAgo).getTime();
  const out: WeekBar[] = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const start = edge(7 * w + 6);
    const end = edge(7 * w - 1);
    const cents = sales.reduce((sum, s) => {
      const t = Date.parse(s.soldAt);
      return t >= start && t < end ? sum + Math.round(s.total * 100) : sum;
    }, 0);
    out.push({ start, total: cents / 100 });
  }
  if (current !== null) out[out.length - 1].total = current;
  return out;
}

/** The line beside the title. A slower week states last week's number, nothing more. */
export function weekComparison(bars: WeekBar[], money: (n: number) => string): string | null {
  if (bars.length < 2) return null;
  const now = bars[bars.length - 1].total;
  const before = bars[bars.length - 2].total;
  if (before <= 0) return null;
  const diff = Math.round(now) - Math.round(before);
  if (diff > 0) return `${money(diff)} more than last week`;
  return diff === 0 ? "Same as last week" : `Last week ${money(before)}`;
}

/** Labels for the 7 day bars, oldest first: "Sat" ... "Today". */
export function dayLabels(nowMs: number): string[] {
  const d = new Date(nowMs);
  return Array.from({ length: 7 }, (_, i) =>
    i === 6 ? "Today" : new Date(d.getFullYear(), d.getMonth(), d.getDate() - (6 - i)).toLocaleDateString("en-US", { weekday: "short" }),
  );
}
