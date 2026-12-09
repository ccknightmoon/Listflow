import { describe, it, expect } from "vitest";
import { buildWeeklySummary, summaryText, weeklyDue, type SoldLine, type LiveLine } from "./weekly-summary";

const NOW = Date.parse("2026-12-07T12:00:00Z"); // a Monday
const d = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const S = (title: string, price: number, days: number, over: Partial<SoldLine> = {}): SoldLine => ({ title, price, fee: 4, cost: 5, brand: "Nike", itemType: "Hoodie", soldAt: d(days), ...over });
const L = (title: string, days: number, over: Partial<LiveLine> = {}): LiveLine => ({ title, price: 30, listedAt: d(days), brand: "Nike", itemType: "Hoodie", ...over });

describe("weekly summary", () => {
  it("sold, revenue and profit for the last 7 days; missing costs counted, not guessed", () => {
    const s = buildWeeklySummary([S("A", 40, 1), S("B", 30, 3, { cost: null }), S("old", 99, 10)], [], NOW);
    expect(s).toMatchObject({ soldCount: 2, revenue: 70, profit: 40 + 30 - 8 - 5, missingCost: 1 });
    expect(s.topSold[0]).toEqual({ title: "A", price: 40 });
  });
  it("stuck items (60+ days) oldest first; source more of = best sell-through over 30 days", () => {
    const s = buildWeeklySummary(
      [S("a", 30, 2), S("b", 30, 10), S("c", 30, 20), S("t1", 20, 5, { brand: "Gildan", itemType: "T-Shirt" }), S("t2", 20, 6, { brand: "Gildan", itemType: "T-Shirt" })],
      [L("old1", 90), L("old2", 61), L("new", 5), ...Array.from({ length: 6 }, (_, i) => L(`n${i}`, 10))],
      NOW,
    );
    expect(s.stuckCount).toBe(2);
    expect(s.stuck[0]).toMatchObject({ title: "old1", days: 90 });
    expect(s.sourceMore[0]).toMatchObject({ label: "Gildan T-Shirt", sold30: 2, live: 0 });
  });
  it("email/push text and timing", () => {
    const t = summaryText(buildWeeklySummary([S("A", 40, 1, { cost: null })], [], NOW, { approximate: true }), "https://x.app");
    expect(t.subject).toBe("Listflow week: 1 sold, $40.00");
    expect(t.text).toContain("(approx.)");
    expect(t.text).toContain("1 sale has no cost entered");
    expect(weeklyDue(null, NOW)).toBe(true);
    expect(weeklyDue(d(2), NOW)).toBe(false);
    expect(weeklyDue(null, NOW - 86_400_000)).toBe(false); // Sunday
  });
});

describe("weekly email haul lines", () => {
  it("lists recent hauls with break-even or what's left", () => {
    const base = buildWeeklySummary([], [], Date.parse("2026-12-07T12:00:00Z"), { approximate: true });
    const t = summaryText({ ...base, hauls: [
      { name: "Rag house", costIn: 120, netOut: 150, sold: 9, items: 40, breakEvenOn: "2026-12-01" },
      { name: "Goodwill", costIn: 50, netOut: 20, sold: 2, items: 10, breakEvenOn: null },
    ] }, "https://x.app");
    expect(t.text).toContain("- Rag house: $120.00 in, $150.00 back, 9 of 40 sold, paid off 2026-12-01");
    expect(t.text).toContain("- Goodwill: $50.00 in, $20.00 back, 2 of 10 sold, $30.00 to go");
  });
});
