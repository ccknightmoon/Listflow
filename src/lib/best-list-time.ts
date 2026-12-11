// Round 5 #8: best time to list, from the seller's OWN sales only.
// We look at when their buyers actually bought (day of week + 3-hour block,
// in the phone's own time) and suggest listing just before the busiest
// block, so new items are fresh at the top of "newly listed" then.
// Needs MIN_SALES sales; with fewer we say so instead of guessing.
import { QUICK_PICK_MIN_AHEAD_MS, type QuickPick } from "@/lib/schedule-time";

export const MIN_SALES = 10;
export const BLOCK_HOURS = 3;
/** List this many hours before the busy block starts. */
export const LEAD_HOURS = 1;

export interface BestTime {
  weekday: number; // 0 = Sunday
  hour: number; // local hour to list at
  sales: number;
  dayShare: number; // share of sales on that weekday
  blockShare: number; // share of sales in that hour block (any day)
  busyDay: number; // the weekday buyers bought most
  busyHour: number; // start of the busiest block
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** soldAt in any parseable form. getDay/getHours = the phone's own time zone. */
export function bestListTime(soldAts: Array<string | Date>): BestTime | null {
  const ds = soldAts.map((v) => (typeof v === "string" ? new Date(v) : v)).filter((d) => Number.isFinite(d.getTime()));
  if (ds.length < MIN_SALES) return null;
  const days = new Array(7).fill(0);
  const blocks = new Array(24 / BLOCK_HOURS).fill(0);
  for (const d of ds) {
    days[d.getDay()]++;
    blocks[Math.floor(d.getHours() / BLOCK_HOURS)]++;
  }
  const maxIdx = (xs: number[]) => xs.reduce((best, v, i) => (v > xs[best] ? i : best), 0);
  const weekday = maxIdx(days);
  const block = maxIdx(blocks);
  // No real pattern (busiest day under 1.3x an even spread): don't pretend.
  if (days[weekday] / ds.length < (1 / 7) * 1.3 && blocks[block] / ds.length < (BLOCK_HOURS / 24) * 1.3) return null;
  const hour = (block * BLOCK_HOURS - LEAD_HOURS + 24) % 24;
  // Listing the hour before a midnight block lands on the day before.
  const listDay = block * BLOCK_HOURS - LEAD_HOURS < 0 ? (weekday + 6) % 7 : weekday;
  return { weekday: listDay, hour, sales: ds.length, dayShare: days[weekday] / ds.length, blockShare: blocks[block] / ds.length, busyDay: weekday, busyHour: block * BLOCK_HOURS };
}

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;

/** "Sunday 7 PM" */
export function bestTimeLabel(b: Pick<BestTime, "weekday" | "hour">): string {
  return `${DAYS[b.weekday]} ${hourLabel(b.hour)}`;
}

/** Why, in plain words. */
export function bestTimeWhy(b: BestTime): string {
  return `${Math.round(b.dayShare * 100)}% of your last ${b.sales} sales were on a ${DAYS[b.busyDay]}, and most sales came between ${hourLabel(b.busyHour)} and ${hourLabel((b.busyHour + BLOCK_HOURS) % 24)}. Listing just before puts them at the top of "newly listed" then.`;
}

/** Next time this weekday/hour comes round (at least 20 min ahead), as a quick pick. */
export function bestTimePick(b: Pick<BestTime, "weekday" | "hour">, now = new Date()): QuickPick {
  const d = new Date(now);
  d.setHours(b.hour, 0, 0, 0);
  let add = (b.weekday - now.getDay() + 7) % 7;
  d.setDate(d.getDate() + add);
  if (d.getTime() - now.getTime() < QUICK_PICK_MIN_AHEAD_MS) {
    add = 7;
    d.setDate(d.getDate() + add);
  }
  return { label: `Best: ${DAYS[b.weekday].slice(0, 3)} ${hourLabel(b.hour)}`, at: d };
}
