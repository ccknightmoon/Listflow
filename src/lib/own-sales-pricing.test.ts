import { describe, expect, it } from "vitest";
import { ownSalesSummary, similarity } from "./own-sales-pricing";

const sale = (o: Partial<Parameters<typeof similarity>[1]> = {}) => ({ listingId: "1", title: "Lacoste Polo Shirt Green", price: 30, soldAt: "2026-11-20T00:00:00Z", listedAt: "2026-11-08T00:00:00Z", brand: "Lacoste", itemType: "Polo", size: "L", ...o });
const q = { title: "Lacoste Polo Shirt Navy Size 5", brand: "Lacoste", itemType: "Polo", size: "L" };

describe("own sold history pricing", () => {
  it("same brand + type matches; different brand never does", () => {
    expect(similarity(q, sale())).toBeGreaterThanOrEqual(4);
    expect(similarity(q, sale({ brand: "Nike" }))).toBe(0);
  });
  it("summarizes range, median and days to sell", () => {
    const s = ownSalesSummary(q, [sale({ price: 28 }), sale({ listingId: "2", price: 35 }), sale({ listingId: "3", price: 30 }), sale({ listingId: "4", brand: "Nike", price: 99 })]);
    expect(s).toMatchObject({ count: 3, low: 28, high: 35, median: 30, avgDaysToSell: 12 });
  });
  it("null when nothing comparable", () => {
    expect(ownSalesSummary({ ...q, brand: "Gucci" }, [sale()])).toBeNull();
    expect(ownSalesSummary(q, [])).toBeNull();
  });
  it("brand found in the title of a sale without a draft", () => {
    expect(similarity(q, sale({ brand: null, itemType: null }))).toBeGreaterThanOrEqual(4);
  });
});
