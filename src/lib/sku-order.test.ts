import { describe, expect, it } from "vitest";
import { aheadInLine, inSkuOrder, MAX_TURN_WAIT_MS, stampInOrder, staggeredTimes, waitingFor } from "./sku-order";

describe("list all in SKU order", () => {
  it("numbers as numbers, no SKU last in batch order", () => {
    const skus: Record<number, string | undefined> = { 0: "1757", 1: undefined, 2: "999", 3: "1756", 4: "1000", 5: undefined };
    expect(inSkuOrder([0, 1, 2, 3, 4, 5], (i) => skus[i])).toEqual([2, 4, 3, 0, 1, 5]);
  });
  it("scheduled batch starts one minute apart", () => {
    expect(staggeredTimes("2026-12-13T15:00:00.000Z", 3)).toEqual(["2026-12-13T15:00:00.000Z", "2026-12-13T15:01:00.000Z", "2026-12-13T15:02:00.000Z"]);
  });
});

describe("wait your turn: a batch lists lowest SKU first (Dec 15)", () => {
  const now = 1_000_000;
  it("counts lower SKUs still on their way; equal/higher don't hold it up", () => {
    expect(aheadInLine("25", [{ sku: "23", dueAt: now }, { sku: "24", dueAt: now + 10_000 }, { sku: "25", dueAt: now }, { sku: "30", dueAt: now }], now))
      .toEqual({ ahead: 2, first: "23", waitMs: 3_000 });
    expect(aheadInLine("20", [{ sku: "21", dueAt: now }, { sku: null, dueAt: now }], now).ahead).toBe(0);
    expect(aheadInLine("1000", [{ sku: "999", dueAt: now }], now).ahead).toBe(1);
  });
  it("no SKU goes last; a far-off item doesn't block", () => {
    expect(aheadInLine(null, [{ sku: "5", dueAt: now }, { sku: null, dueAt: now }], now).ahead).toBe(1);
    expect(aheadInLine("9", [{ sku: "5", dueAt: now + MAX_TURN_WAIT_MS + 1 }], now).ahead).toBe(0);
  });
  it("waits until the earlier one is due (max a minute at a time)", () => {
    expect(aheadInLine("9", [{ sku: "5", dueAt: now + 20_000 }], now).waitMs).toBe(22_000);
    expect(aheadInLine("9", [{ sku: "5", dueAt: now + 600_000 }], now).waitMs).toBe(60_000);
  });
  it("one go gets one time each, in order", () => {
    expect(stampInOrder([{ a: 1 }, { a: 2 }], Date.parse("2026-12-15T00:00:00.000Z")).map((j) => j.created_at))
      .toEqual(["2026-12-15T00:00:00.000Z", "2026-12-15T00:00:00.001Z"]);
  });
});

describe("waitingFor", () => {
  it("names the lowest open SKU below, numbers as numbers", () => {
    expect(waitingFor("1784", ["1786", "1780", "999", null])).toBe("999");
    expect(waitingFor("1784", ["1785", "1790"])).toBeNull();
  });
  it("never holds an item without a SKU", () => {
    expect(waitingFor("", ["1"])).toBeNull();
    expect(waitingFor(undefined, ["1"])).toBeNull();
  });
});
