import { describe, expect, it } from "vitest";
import { applyCardChunk, initialCardScan, nextCardChunk, planCardItems } from "./server-card-grouping";
import type { Fingerprint } from "./photo-fingerprint";

const tee = { shot: "front", type: "tee", colors: ["black"], print: true, fabric: "knit" } as unknown as Fingerprint;

describe("server card grouping", () => {
  it("scans in chunks, maps local indexes, marks failed chunks unread", () => {
    let s = initialCardScan(20);
    const c1 = nextCardChunk(s, 20);
    expect(c1).toEqual([...Array(15).keys()]);
    s = applyCardChunk(s, c1, { markers: [{ index: 4, code: "7" }], fingerprints: c1.map(() => tee) });
    const c2 = nextCardChunk(s, 20);
    expect(c2).toEqual([15, 16, 17, 18, 19]);
    s = applyCardChunk(s, c2, null);
    expect(s).toMatchObject({ cursor: 20, markers: [{ index: 4, code: "7" }], unread: [15, 16, 17, 18, 19] });
  });

  it("the same SKU on two cards: the second item is saved without it, with a note", () => {
    const scan = { cursor: 10, markers: [{ index: 4, code: "50" }, { index: 9, code: "50" }], prints: Array(10).fill(tee), unread: [] };
    const plan = planCardItems({ total: 10, scan })!;
    expect(plan.items.map((i) => i.sku)).toEqual(["50", undefined]);
    expect(plan.items.map((i) => i.card)).toEqual([4, 9]); // the SKU photo, for the review card
    expect(plan.items[1].skuNote).toMatch(/two cards/);
    expect(plan.items.every((i) => !i.check)).toBe(true);
  });

  it("a SKU already used by another draft is never given to this batch by renumbering", () => {
    const scan = { cursor: 20, markers: [4, 9, 14, 19].map((i, k) => ({ index: i, code: ["101", "102", "108", "104"][k] })), prints: Array(20).fill(tee), unread: [] };
    const plan = planCardItems({ total: 20, scan, used: new Set(["103"]) })!;
    expect(plan.items.map((i) => i.sku)).not.toContain("103");
  });
});
