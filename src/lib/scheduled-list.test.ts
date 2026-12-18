import { describe, expect, it } from "vitest";
import {
  applyOrder, byStartTime, cleanSku, dayLabel, duplicateTargets, groupByDay, homeDetail, renumberPlan, reorderPlan, scheduledSummary, upcoming,
  type ScheduledRow,
} from "@/lib/scheduled-list";

const now = new Date(2026, 11, 18, 15, 0); // Dec 18, 3:00 PM local
const at = (h: number, m: number, day = 18) => new Date(2026, 11, day, h, m).toISOString();
const row = (sku: string | null, startTime: string | null, extra: Partial<ScheduledRow> = {}): ScheduledRow => ({
  listingId: `L${sku ?? Math.random()}`, draftId: `D${sku ?? Math.random()}`, sku, title: "Tee", thumbnail: null, price: 20, startTime, ...extra,
});

describe("summary + home line", () => {
  it("counts only future rows", () => {
    const rows = [row("1", at(14, 0)), row("2", at(16, 0)), row("3", at(16, 1))];
    expect(upcoming(rows, now.getTime())).toHaveLength(2);
    const s = scheduledSummary(rows, now.getTime());
    expect(s.count).toBe(2);
    expect(s.first).toBe(at(16, 0));
    expect(s.last).toBe(at(16, 1));
  });
  it("one day: first and last time", () => {
    expect(homeDetail([row("1", at(16, 0)), row("2", at(16, 5))], now)).toMatch(/^first goes live 4:00\sPM, last 4:05\sPM$/);
    expect(homeDetail([row("1", at(16, 0))], now)).toMatch(/^goes live 4:00\sPM$/);
  });
  it("tomorrow only names the day", () => {
    expect(homeDetail([row("1", at(9, 0, 19))], now)).toMatch(/^goes live Tomorrow 9:00\sAM$/);
  });
  it("several days: counts per day", () => {
    expect(homeDetail([row("1", at(16, 0)), row("2", at(16, 1)), row("3", at(9, 0, 19))], now)).toBe("Today 2 · Tomorrow 1");
  });
  it("nothing upcoming = empty", () => {
    expect(homeDetail([row("1", at(9, 0))], now)).toBe("");
  });
  it("day labels", () => {
    expect(dayLabel(at(23, 0), now)).toBe("Today");
    expect(dayLabel(at(0, 30, 19), now)).toBe("Tomorrow");
    expect(dayLabel(at(10, 0, 21), now)).not.toMatch(/Today|Tomorrow/);
  });
});

describe("order + groups", () => {
  it("sorts by time, then SKU as numbers", () => {
    const rows = [row("1000", at(16, 0)), row("999", at(16, 0)), row("5", at(15, 30))];
    expect(byStartTime(rows).map((r) => r.sku)).toEqual(["5", "999", "1000"]);
  });
  it("groups by day", () => {
    const g = groupByDay([row("2", at(9, 0, 19)), row("1", at(16, 0))], now);
    expect(g.map((x) => [x.label, x.rows.length])).toEqual([["Today", 1], ["Tomorrow", 1]]);
  });
});

describe("renumber", () => {
  const rows = [row("1769", at(16, 0)), row("1770", at(16, 1)), row("1771", at(16, 2))];
  it("gives start, start+1… in shown order", () => {
    expect(renumberPlan(rows, "1842")!.map((c) => [c.from, c.to])).toEqual([["1769", "1842"], ["1770", "1843"], ["1771", "1844"]]);
  });
  it("skips rows already right and rows not made in Listflow", () => {
    const plan = renumberPlan([row("1842", at(16, 0)), row("7", at(16, 1), { draftId: null }), row("1", at(16, 2))], "1842")!;
    expect(plan.map((c) => c.to)).toEqual(["1843"]);
  });
  it("keeps leading zeros and refuses non-numbers", () => {
    expect(renumberPlan([row("a", at(16, 0)), row("b", at(16, 1))], "0098")!.map((c) => c.to)).toEqual(["0098", "0099"]);
    expect(renumberPlan(rows, "abc")).toBeNull();
    expect(renumberPlan(rows, "")).toBeNull();
  });
  it("finds duplicates", () => {
    expect([...duplicateTargets([{ to: "5" }, { to: "6" }, { to: "5" }])]).toEqual(["5"]);
  });
  it("saves in an order that never needs a number still held", () => {
    // 1769→1770, 1770→1771: the second must go first.
    const plan = renumberPlan([row("1769", at(16, 0)), row("1770", at(16, 1))], "1770")!;
    const { order, stuck } = applyOrder(plan);
    expect(stuck).toEqual([]);
    expect(order.map((c) => c.from)).toEqual(["1770", "1769"]);
  });
  it("a swap can't be ordered", () => {
    const { stuck } = applyOrder([
      { draftId: "a", listingId: "1", from: "1", to: "2" },
      { draftId: "b", listingId: "2", from: "2", to: "1" },
    ]);
    expect(stuck).toHaveLength(2);
  });
  it("cleans typed SKUs", () => {
    expect(cleanSku(" 18-42 ")).toBe("1842");
  });
});

describe("times back in SKU order", () => {
  it("swaps slots so lower SKUs go first", () => {
    const rows = [row("1843", at(16, 0)), row("1842", at(16, 1)), row("1844", at(16, 2))];
    expect(reorderPlan(rows, now.getTime())).toEqual([
      { listingId: "L1842", from: at(16, 1), to: at(16, 0) },
      { listingId: "L1843", from: at(16, 0), to: at(16, 1) },
    ]);
  });
  it("already in order = nothing", () => {
    expect(reorderPlan([row("1", at(16, 0)), row("2", at(16, 1))], now.getTime())).toEqual([]);
  });
  it("leaves items going live too soon and items with no SKU alone", () => {
    const rows = [row("3", at(15, 10)), row("2", at(16, 0)), row(null, at(16, 1)), row("1", at(16, 2))];
    const moves = reorderPlan(rows, now.getTime());
    expect(moves.map((m) => m.listingId).sort()).toEqual(["L1", "L2"]);
    expect(moves.find((m) => m.listingId === "L1")!.to).toBe(at(16, 0));
  });
});
