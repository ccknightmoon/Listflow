import { describe, expect, it } from "vitest";
import { inSkuOrder, staggeredTimes } from "./sku-order";

describe("list all in SKU order", () => {
  it("numbers as numbers, no SKU last in batch order", () => {
    const skus: Record<number, string | undefined> = { 0: "1757", 1: undefined, 2: "999", 3: "1756", 4: "1000", 5: undefined };
    expect(inSkuOrder([0, 1, 2, 3, 4, 5], (i) => skus[i])).toEqual([2, 4, 3, 0, 1, 5]);
  });
  it("scheduled batch starts one minute apart", () => {
    expect(staggeredTimes("2026-12-13T15:00:00.000Z", 3)).toEqual(["2026-12-13T15:00:00.000Z", "2026-12-13T15:01:00.000Z", "2026-12-13T15:02:00.000Z"]);
  });
});
