import { describe, it, expect } from "vitest";
import { historyFor, historyHintText, MAX_BLOCK, type HistoryRow } from "./seller-history";

const r = (over: Partial<HistoryRow>): HistoryRow => ({ title: "x", brand: null, item_type: null, suggested_price: null, sold_at: null, ebay_listing_id: "1", item_specifics: null, ...over });

describe("AI learns your history", () => {
  const rows = [
    r({ title: "Nike Hoodie Gray Men's L", brand: "Nike", item_type: "Hoodie", suggested_price: 30, sold_at: "2026-11-01", item_specifics: { Department: ["Men"], Fit: ["Regular"] } }),
    r({ title: "Nike Hoodie Black Men's M", brand: "Nike", item_type: "Hoodie", suggested_price: 34, sold_at: "2026-10-01", item_specifics: { Department: ["Men"] } }),
    r({ title: "Nike Hoodie Red Men's XL", brand: "NIKE", item_type: "hoodie", suggested_price: 40, item_specifics: { Department: ["Men"] } }),
    r({ title: "AI draft never listed", brand: "Nike", item_type: "Hoodie", suggested_price: 999, ebay_listing_id: null }),
    r({ title: "Adidas Tee", brand: "Adidas", item_type: "T-Shirt", suggested_price: 15 }),
  ];
  it("same brand + type, only listed/sold items, sold prices preferred", () => {
    const h = historyFor(rows, { brand: "nike", itemType: "Hoodie" })!;
    expect(h.count).toBe(3);
    expect(h.soldCount).toBe(2);
    expect(h.typicalPrice).toBe(32);
    expect(h.examples.map((e) => e.title)).not.toContain("AI draft never listed");
    expect(h.usual).toEqual({ Department: "Men" });
    expect(h.promptBlock).toContain("facts must come from THIS item's photos");
    expect(historyHintText(h)).toBe("You've listed 3 like this before (2 sold), typical $32.00.");
  });
  it("bounded: ≤5 examples, block ≤700 chars", () => {
    const many = Array.from({ length: 40 }, (_, i) => r({ title: "Nike Hoodie ".repeat(6) + i, brand: "Nike", item_type: "Hoodie", suggested_price: 20 + i }));
    const h = historyFor(many, { brand: "Nike", itemType: "Hoodie" })!;
    expect(h.examples).toHaveLength(5);
    expect(h.promptBlock.length).toBeLessThanOrEqual(MAX_BLOCK);
  });
  it("nothing to go on = null", () => {
    expect(historyFor(rows, { brand: "Unbranded" })).toBeNull();
    expect(historyFor(rows, { brand: "Gucci", itemType: "Bag" })).toBeNull();
    expect(historyFor([], { brand: "Nike" })).toBeNull();
  });
});

import { enrichVisionResult } from "./listing-enrich";
describe("history reaches the AI fill result", () => {
  it("adds the hint when on; nothing when off", async () => {
    const lookup = (q: { brand?: string | null }) => historyFor([r({ title: "Nike Hoodie", brand: "Nike", item_type: "Hoodie", suggested_price: 30, sold_at: "2026-11-01" }), r({ title: "Nike Hoodie 2", brand: "Nike", item_type: "Hoodie", suggested_price: 34 })], q);
    const on = await enrichVisionResult("k", { brand: "Nike", itemType: "Hoodie", suggestedTitle: "Nike Hoodie" }, null, lookup);
    expect(on.historyHint).toContain("You've listed 2 like this before");
    const off = await enrichVisionResult("k", { brand: "Nike", itemType: "Hoodie", suggestedTitle: "Nike Hoodie" }, null, null);
    expect(off.historyHint).toBeUndefined();
  });
});
