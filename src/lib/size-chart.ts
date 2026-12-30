// Size from the tape, by the seller's OWN sizes (Dec 29, 2026: Sel fixed 5 of
// 22 sizes in the Dec 27 batch, every one up a size: untagged/unreadable tees
// picked from a modern chart, M at 21" pit to pit, while Sel's own listed
// tees are M ~19.75", L ~21", XL ~23.5", 2XL ~25.6"). The chart is learned
// from items the seller listed or sold (median pit to pit per letter size,
// 3+ items each); sizes with too few items are filled from their neighbours.
// Pure, tested. Without enough data, callers keep the modern chart.
import { letterSize } from "@/lib/size-mapping";

/** [letter size, middle pit to pit in inches], smallest first. */
export type TeeChart = Array<[string, number]>;

export const CHART_SIZES = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL"] as const;
/** Modern US men's tees (the old fixed chart). */
export const MODERN_TEE: TeeChart = [["XS", 17], ["S", 19], ["M", 21], ["L", 23], ["XL", 25], ["2XL", 27], ["3XL", 29], ["4XL", 31]];
/** Items per size before its median counts. */
export const MIN_PER_SIZE = 3;
/** Learned sizes needed before the chart is used at all. */
export const MIN_SIZES = 3;
/** Within this many inches of the line between two sizes = "between". */
export const BETWEEN_INCHES = 0.4;

const NOT_A_TEE = /\b(women'?s|womens|ladies|juniors?|girls?|boys?|kids?|youth|toddler|baby|infant|sweatshirts?|hoodies?|crew ?necks?|pullovers?|jackets?|coats?|parkas?|fleece|polos?|button|dress|flannel|jerseys?|tank)\b/i;
const IS_TEE = /\b(t-?shirts?|tees?)\b/i;

export interface ChartRow { size: string | null; pit: number | null; text?: string | null }

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * The seller's tee chart from their own listed/sold tees, or null when there
 * aren't enough (fewer than MIN_SIZES sizes with MIN_PER_SIZE items each).
 */
export function learnTeeChart(rows: ChartRow[]): TeeChart | null {
  const by = new Map<string, number[]>();
  for (const r of rows) {
    const text = r.text ?? "";
    if (!IS_TEE.test(text) || NOT_A_TEE.test(text)) continue;
    const size = letterSize(r.size);
    if (!size || !(CHART_SIZES as readonly string[]).includes(size)) continue;
    if (r.pit == null || !Number.isFinite(r.pit) || r.pit < 14 || r.pit > 36) continue;
    by.set(size, [...(by.get(size) ?? []), r.pit]);
  }
  const learned = new Map<string, number>();
  for (const [size, pits] of by) if (pits.length >= MIN_PER_SIZE) learned.set(size, median(pits));
  if (learned.size < MIN_SIZES) return null;
  // Fill missing sizes from the nearest learned one, a modern step (2") apart.
  const idx = (s: string) => (CHART_SIZES as readonly string[]).indexOf(s);
  const known = [...learned.entries()].sort((a, b) => idx(a[0]) - idx(b[0]));
  const chart: TeeChart = CHART_SIZES.map((s) => {
    if (learned.has(s)) return [s, learned.get(s)!];
    const near = known.reduce((b, k) => (Math.abs(idx(k[0]) - idx(s)) < Math.abs(idx(b[0]) - idx(s)) ? k : b));
    return [s, near[1] + (idx(s) - idx(near[0])) * 2];
  });
  // Always growing, at least 0.75" a size (a noisy median can't swap two sizes).
  for (let i = 1; i < chart.length; i++) if (chart[i][1] < chart[i - 1][1] + 0.75) chart[i] = [chart[i][0], chart[i - 1][1] + 0.75];
  return chart.map(([s, n]) => [s, Math.round(n * 100) / 100]);
}

export interface ChartPick { size: string; /** The other size when the tape sits near the line between two. */ between?: string }

/**
 * Size for a pit-to-pit by a chart: the size whose range (halfway to its
 * neighbours) holds it. Null more than 2" outside the chart.
 */
export function pickFromChart(pit: number, chart: TeeChart, shift = 0): ChartPick | null {
  if (!Number.isFinite(pit) || !chart.length) return null;
  const c = chart.map(([s, n]) => [s, n + shift] as [string, number]);
  if (pit < c[0][1] - 2 || pit > c[c.length - 1][1] + 2) return null;
  let i = 0;
  while (i < c.length - 1 && pit > (c[i][1] + c[i + 1][1]) / 2) i++;
  const lo = i > 0 ? (c[i - 1][1] + c[i][1]) / 2 : null;
  const hi = i < c.length - 1 ? (c[i][1] + c[i + 1][1]) / 2 : null;
  if (hi != null && hi - pit <= BETWEEN_INCHES) return { size: c[i][0], between: c[i + 1][0] };
  if (lo != null && pit - lo <= BETWEEN_INCHES) return { size: c[i][0], between: c[i - 1][0] };
  return { size: c[i][0] };
}

/** Middle of a letter size in a chart (for "the tape says another size"). */
export function chartMiddle(chart: TeeChart, size: string): number | null {
  return chart.find(([s]) => s === size)?.[1] ?? null;
}
