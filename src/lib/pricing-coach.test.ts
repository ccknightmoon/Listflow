import { describe, it, expect } from "vitest";
import { coachFlags, suggestPrice, suggestRaise, underpricedFlags, type CoachItem } from "./pricing-coach";
import type { OwnSale } from "./own-sales-pricing";

const sale = (price: number, over: Partial<OwnSale> = {}): OwnSale => ({ listingId: `s${price}`, title: "Nike Hoodie Gray Pullover", price, soldAt: "2026-11-01T00:00:00Z", listedAt: null, brand: "Nike", itemType: "Hoodie", size: "L", ...over });
const item = (over: Partial<CoachItem> = {}): CoachItem => ({ listingId: "1", draftId: "d", title: "Nike Hoodie Black Pullover", price: 59, brand: "Nike", itemType: "Hoodie", size: "M", floor: null, cost: null, listedAt: null, ...over });

describe("pricing coach", () => {
  const sales = [sale(30), sale(34), sale(38)];
  it("flags an item priced well above its own sold history, with a suggestion", () => {
    const [f] = coachFlags([item()], sales);
    expect(f).toMatchObject({ soldCount: 3, soldMedian: 34, suggested: 37.99, overBy: 74 });
    expect(f.reason).toContain("You sold 3 like this for $30.00–$38.00");
  });
  it("no flag when close to history, too few sales, or another brand", () => {
    expect(coachFlags([item({ price: 42 })], sales)).toEqual([]);
    expect(coachFlags([item()], [sale(30)])).toEqual([]);
    expect(coachFlags([item({ brand: "Adidas", title: "Adidas Hoodie" })], sales)).toEqual([]);
  });
  it("the suggestion never goes under the floor or cost, and no flag if they leave nothing to adjust", () => {
    expect(suggestPrice(34, { price: 59, floor: 45, cost: 10 })).toBe(45);
    expect(coachFlags([item({ floor: 58.9 })], sales)).toEqual([]);
  });
});

describe("under-priced flag", () => {
  const sales = [sale(30), sale(34), sale(38)];
  const now = Date.parse("2026-12-11T00:00:00Z");
  it("flags a new listing priced well below its own sold history, suggesting a raise", () => {
    const [f] = underpricedFlags([item({ price: 19.99, listedAt: "2026-12-01T00:00:00Z" })], sales, now);
    expect(f).toMatchObject({ direction: "under", suggested: 33.99, soldMedian: 34, overBy: 41 });
    expect(f.reason).toContain("% lower");
  });
  it("skips old listings, small gaps, too few sales and items above history", () => {
    expect(underpricedFlags([item({ price: 19.99, listedAt: "2026-08-01T00:00:00Z" })], sales, now)).toEqual([]);
    const fresh = "2026-12-01T00:00:00Z";
    expect(underpricedFlags([item({ price: 19.99 })], sales, now)).toEqual([]); // unknown age
    expect(underpricedFlags([item({ price: 29, listedAt: fresh })], sales, now)).toEqual([]);
    expect(underpricedFlags([item({ price: 19.99, listedAt: fresh })], [sale(30), sale(34)], now)).toEqual([]);
    expect(underpricedFlags([item({ listedAt: fresh })], sales, now)).toEqual([]);
  });
  it("suggestRaise never goes below the current price", () => {
    expect(suggestRaise(34, 40)).toBe(40);
    expect(suggestRaise(34, 10)).toBe(33.99);
  });
});
