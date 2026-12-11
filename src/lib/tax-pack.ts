// Year-end tax pack (round-3 upgrade 7). Pure. Prep material for an
// accountant, not tax advice.
//  - Miles + supplies/other expenses the seller logged (business_expenses).
//  - Unsold stock on the last day of the period (count, asking value, and
//    cost where the seller entered one).

/** IRS business standard mileage rates, $/mile, by date range (inclusive start). */
export const MILEAGE_RATES: Array<{ from: string; rate: number }> = [
  { from: "2024-01-01", rate: 0.67 },
  { from: "2025-01-01", rate: 0.70 },
  { from: "2026-01-01", rate: 0.725 },
  { from: "2026-07-01", rate: 0.76 }, // IRS mid-year increase for the rest of 2026
];

/** The rate for a YYYY-MM-DD date; the newest rate after the table ends (flagged by isLatestRateGuess). */
export function mileageRate(day: string): number {
  let r = MILEAGE_RATES[0].rate;
  for (const x of MILEAGE_RATES) if (day >= x.from) r = x.rate;
  return r;
}

/** True when the date is past the year of the newest known rate (the rate is a guess). */
export function isLatestRateGuess(day: string): boolean {
  const last = MILEAGE_RATES[MILEAGE_RATES.length - 1].from.slice(0, 4);
  return day.slice(0, 4) > last;
}

export type ExpenseKind = "mileage" | "supplies" | "other";
export interface ExpenseRow { id: string; spentOn: string; kind: ExpenseKind; miles: number | null; amount: number | null; note: string | null }

export interface ExpenseSummary {
  miles: number;
  mileageDeduction: number;
  supplies: number;
  other: number;
  rateGuess: boolean;
  rows: Array<ExpenseRow & { deduction: number }>;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function summarizeExpenses(rows: ExpenseRow[], period: { start: number; end: number }): ExpenseSummary {
  const from = ymd(period.start), to = ymd(period.end); // end is exclusive
  const inP = rows.filter((r) => r.spentOn >= from && r.spentOn < to).sort((a, b) => a.spentOn.localeCompare(b.spentOn));
  let miles = 0, mileage = 0, supplies = 0, other = 0, guess = false;
  const out = inP.map((r) => {
    let deduction = 0;
    if (r.kind === "mileage" && r.miles) {
      deduction = r2(r.miles * mileageRate(r.spentOn));
      miles += r.miles;
      mileage += deduction;
      if (isLatestRateGuess(r.spentOn)) guess = true;
    } else if (r.amount) {
      deduction = r2(r.amount);
      if (r.kind === "supplies") supplies += deduction;
      else other += deduction;
    }
    return { ...r, deduction };
  });
  return { miles: Math.round(miles * 10) / 10, mileageDeduction: r2(mileage), supplies: r2(supplies), other: r2(other), rateGuess: guess, rows: out };
}

/** Parse a log entry from a request body; returns an error message or the clean row (no id). */
export function parseExpense(b: unknown): { error: string } | Omit<ExpenseRow, "id"> {
  const o = (b ?? {}) as Record<string, unknown>;
  const kind = o.kind;
  if (kind !== "mileage" && kind !== "supplies" && kind !== "other") return { error: "Pick miles, supplies or other." };
  const spentOn = typeof o.spentOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.spentOn) && Number.isFinite(Date.parse(o.spentOn)) ? o.spentOn : null;
  if (!spentOn) return { error: "Pick a date." };
  if (spentOn > ymd(Date.now() + 86_400_000)) return { error: "The date can't be in the future." };
  const note = typeof o.note === "string" && o.note.trim() ? o.note.trim().slice(0, 200) : null;
  const n = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);
  if (kind === "mileage") {
    const miles = n(o.miles);
    if (!Number.isFinite(miles) || miles <= 0 || miles > 5000) return { error: "Miles must be between 0.1 and 5,000." };
    return { spentOn, kind, miles: Math.round(miles * 10) / 10, amount: null, note };
  }
  const amount = n(o.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return { error: "Enter an amount over $0." };
  return { spentOn, kind, miles: null, amount: r2(amount), note };
}

export interface StockItem { createdAt: string; soldAt: string | null; price: number | null; cost: number | null; /** false = a draft never listed (counted apart) */ listed?: boolean }
export interface StockSnapshot { day: string; count: number; askingValue: number; costValue: number; withCost: number; missingCost: number; /** drafts on hand that were never listed */ unlisted: number }

/** Items on hand at the end of the period: added before it ended and not sold by then. */
export function stockSnapshot(items: StockItem[], endMs: number): StockSnapshot {
  let count = 0, asking = 0, cost = 0, withCost = 0, unlisted = 0;
  for (const it of items) {
    const c = Date.parse(it.createdAt);
    if (!Number.isFinite(c) || c >= endMs) continue;
    if (it.soldAt) { const s = Date.parse(it.soldAt); if (Number.isFinite(s) && s < endMs) continue; }
    if (it.listed === false) { unlisted++; continue; }
    count++;
    if (it.price && it.price > 0) asking += it.price;
    if (typeof it.cost === "number" && it.cost >= 0) { cost += it.cost; withCost++; }
  }
  return { day: ymd(endMs - 1), count, askingValue: r2(asking), costValue: r2(cost), withCost, missingCost: count - withCost, unlisted };
}
