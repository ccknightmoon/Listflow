import { describe, it, expect } from "vitest";
import { mileageRate, isLatestRateGuess, summarizeExpenses, parseExpense, stockSnapshot, type ExpenseRow } from "./tax-pack";

const y2026 = { start: Date.UTC(2026, 0, 1), end: Date.UTC(2027, 0, 1) };
const row = (over: Partial<ExpenseRow>): ExpenseRow => ({ id: "x", spentOn: "2026-03-01", kind: "mileage", miles: 10, amount: null, note: null, ...over });

describe("tax pack", () => {
  it("uses the IRS rate for the date, including the mid-2026 change", () => {
    expect(mileageRate("2025-12-31")).toBe(0.70);
    expect(mileageRate("2026-06-30")).toBe(0.725);
    expect(mileageRate("2026-07-01")).toBe(0.76);
    expect(isLatestRateGuess("2026-12-31")).toBe(false);
    expect(isLatestRateGuess("2027-01-02")).toBe(true);
  });
  it("adds up miles and expenses inside the period only", () => {
    const s = summarizeExpenses([
      row({ miles: 10, spentOn: "2026-03-01" }),
      row({ miles: 20, spentOn: "2026-08-01" }),
      row({ kind: "supplies", miles: null, amount: 12.5 }),
      row({ kind: "other", miles: null, amount: 40 }),
      row({ miles: 99, spentOn: "2025-12-31" }),
    ], y2026);
    expect(s).toMatchObject({ miles: 30, mileageDeduction: 22.45, supplies: 12.5, other: 40, rateGuess: false });
    expect(s.rows).toHaveLength(4);
  });
  it("validates log entries", () => {
    expect(parseExpense({ kind: "mileage", spentOn: "2026-12-01", miles: "12.34" })).toMatchObject({ miles: 12.3, amount: null });
    expect(parseExpense({ kind: "supplies", spentOn: "2026-12-01", amount: 9.999, note: " tape " })).toMatchObject({ amount: 10, note: "tape" });
    expect(parseExpense({ kind: "mileage", spentOn: "2026-12-01", miles: 0 })).toHaveProperty("error");
    expect(parseExpense({ kind: "gas", spentOn: "2026-12-01", amount: 5 })).toHaveProperty("error");
    expect(parseExpense({ kind: "other", spentOn: "12/01/2026", amount: 5 })).toHaveProperty("error");
    expect(parseExpense({ kind: "other", spentOn: "2099-01-01", amount: 5 })).toHaveProperty("error");
  });
  it("counts stock on hand at the end of the period", () => {
    const s = stockSnapshot([
      { createdAt: "2026-05-01T00:00:00Z", soldAt: null, price: 20, cost: 3 },
      { createdAt: "2026-05-01T00:00:00Z", soldAt: "2027-01-05T00:00:00Z", price: 30, cost: null },
      { createdAt: "2026-05-01T00:00:00Z", soldAt: "2026-11-05T00:00:00Z", price: 40, cost: 2 },
      { createdAt: "2027-01-02T00:00:00Z", soldAt: null, price: 50, cost: 1 },
      { createdAt: "2026-05-01T00:00:00Z", soldAt: null, price: 15, cost: null, listed: false },
    ], y2026.end);
    expect(s).toEqual({ day: "2026-12-31", count: 2, askingValue: 50, costValue: 3, withCost: 1, missingCost: 1, unlisted: 1 });
  });
});
