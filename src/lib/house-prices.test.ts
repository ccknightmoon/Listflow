import { describe, it, expect } from "vitest";
import { garmentKind, houseSummary, isGenericBrand, type HouseListing } from "@/lib/house-prices";
import { decidePrice, type HouseInput } from "@/lib/price-autopilot";
import type { PriceSuggestion } from "@/lib/pricing";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const L = (o: Partial<HouseListing>): HouseListing => ({ title: "", brand: null, itemType: null, size: null, price: 20, listedAt: daysAgo(10), madeHere: false, ...o });

describe("garmentKind", () => {
  it("matches the AI's types and imported eBay category names", () => {
    expect(garmentKind("T-Shirt")).toBe("tee");
    expect(garmentKind("T-Shirts")).toBe("tee");
    expect(garmentKind("Long Sleeve T-Shirt")).toBe("tee");
    expect(garmentKind("Coats, Jackets & Vests")).toBe("jacket");
    expect(garmentKind("Vest")).toBe("jacket");
    expect(garmentKind("Hoodies & Sweatshirts")).toBe("hoodie");
    expect(garmentKind("Sweatshirt")).toBe("hoodie");
    expect(garmentKind("Jeans")).toBe("jeans");
    expect(garmentKind("Casual Button-Down Shirts")).toBe("buttonshirt");
    expect(garmentKind(null, "Carhartt Detroit Jacket Men's XL")).toBe("jacket");
    expect(garmentKind("Uniforms")).toBeNull();
  });
});

describe("isGenericBrand", () => {
  it("blank-shirt makers and no brand say nothing about price", () => {
    for (const b of ["", "Unbranded", "Gildan", "Hanes", "Fruit of the Loom", "XXX", "Port & Company"]) expect(isGenericBrand(b)).toBe(true);
    for (const b of ["Carhartt", "Harley-Davidson", "Polo Ralph Lauren"]) expect(isGenericBrand(b)).toBe(false);
  });
});

describe("houseSummary", () => {
  const carhartt = [
    L({ title: "Carhartt Detroit Jacket Men's L Brown", brand: "Carhartt", itemType: "Coats, Jackets & Vests", price: 79.99 }),
    L({ title: "Carhartt Active Jacket Hooded Men's XL", brand: "Carhartt", itemType: "Coats, Jackets & Vests", price: 69.99 }),
    L({ title: "Carhartt Chore Coat Duck Canvas", brand: "Carhartt", itemType: "Coats, Jackets & Vests", price: 89.99 }),
    // A Carhartt tee is not a comparable for a Carhartt jacket.
    L({ title: "Carhartt Pocket Tee XL", brand: "Carhartt", itemType: "T-Shirts", price: 19.99 }),
  ];
  it("uses the middle price of similar same-brand, same-kind listings", () => {
    const { similar } = houseSummary({ title: "Carhartt Super Dux Jacket Men's XL", brand: "Carhartt", itemType: "Jacket", size: "XL" }, carhartt, NOW);
    expect(similar).toMatchObject({ basis: "similar", count: 3, median: 79.99, low: 69.99, high: 89.99 });
  });
  it("needs 3 similar listings", () => {
    const { similar } = houseSummary({ title: "Carhartt Jacket", brand: "Carhartt", itemType: "Jacket", size: "M" }, carhartt.slice(0, 2), NOW);
    expect(similar).toBeNull();
  });
  it("prefers prices the seller set in Listflow when there are 3+", () => {
    const rows = [
      ...carhartt.slice(0, 3),
      L({ title: "Carhartt Jacket A", brand: "Carhartt", itemType: "Jacket", price: 59.99, madeHere: true }),
      L({ title: "Carhartt Jacket B", brand: "Carhartt", itemType: "Jacket", price: 59.99, madeHere: true }),
      L({ title: "Carhartt Jacket C", brand: "Carhartt", itemType: "Jacket", price: 64.99, madeHere: true }),
    ];
    expect(houseSummary({ title: "Carhartt Jacket", brand: "Carhartt", itemType: "Jacket", size: "L" }, rows, NOW).similar?.median).toBe(59.99);
  });
  it("prefers listings from the last 120 days when there are enough", () => {
    const rows = [
      ...carhartt.slice(0, 3).map((l) => ({ ...l, listedAt: daysAgo(400), price: 120 })),
      ...carhartt.slice(0, 3),
    ];
    expect(houseSummary({ title: "Carhartt Jacket", brand: "Carhartt", itemType: "Jacket", size: "L" }, rows, NOW).similar?.median).toBe(79.99);
  });
  it("gives a kind-wide price from 8+ listings of the same kind", () => {
    const tees = Array.from({ length: 9 }, (_, i) => L({ title: `Graphic Tee ${i}`, itemType: "T-Shirts", price: 20 + i }));
    const { similar, kind } = houseSummary({ title: "Four Cows Graphic T-Shirt", brand: "Gildan", itemType: "T-Shirt", size: "2XL" }, tees, NOW);
    expect(similar).toBeNull();
    expect(kind).toMatchObject({ basis: "kind", count: 9, median: 24, kindLabel: "T-shirts" });
  });
});

const comps = (price: number, n = 10): PriceSuggestion => ({ suggestedPrice: price, avgSold: price, activeRangeLow: price - 5, activeRangeHigh: price + 5, sellOdds: "Medium", comparableSoldCount: 0, comparableActiveCount: n });
const S = (median: number, count: number, basis: "similar" | "kind" = "similar") => ({ basis, count, low: median - 5, high: median + 5, median, kindLabel: "T-shirts" });

describe("decidePrice with house prices", () => {
  it("own sales still come first", () => {
    const own = { count: 3, low: 25, high: 32, median: 28, avgDaysToSell: 10, matches: [] };
    expect(decidePrice(comps(40), own, { similar: S(22.49, 5), kind: null, brandMatters: true }).priceSource).toBe("own");
  });
  it("similar own listings beat eBay comps", () => {
    const p = decidePrice(comps(40), null, { similar: S(80, 4), kind: null, brandMatters: true });
    expect(p).toMatchObject({ priceSource: "house", suggestedPrice: 79.99, houseCount: 4 });
    expect(p.priceSourceLabel).toMatch(/your 4 similar listings/);
  });
  it("a brand you've never listed: eBay comps beat your kind-wide price", () => {
    const h: HouseInput = { similar: null, kind: S(27.99, 500, "kind"), brandMatters: true };
    expect(decidePrice(comps(45), null, h).priceSource).toBe("comps");
  });
  it("no brand / blank shirt: your usual price for the kind beats comps", () => {
    const h: HouseInput = { similar: null, kind: S(24, 500, "kind"), brandMatters: false };
    const p = decidePrice(comps(18), null, h);
    expect(p).toMatchObject({ priceSource: "kind", suggestedPrice: 23.99 });
    expect(p.priceSourceLabel).toBe("Your usual T-shirts price (500 listings)");
  });
  it("new with tags: comps before own (used) listings", () => {
    expect(decidePrice(comps(60), null, { similar: S(30, 5), kind: null, brandMatters: true, isNew: true }).priceSource).toBe("comps");
  });
  it("house price far under comps is flagged", () => {
    expect(decidePrice(comps(60), null, { similar: S(30, 5), kind: null, brandMatters: true }).priceWarning).toMatch(/25%/);
  });
  it("without house data nothing changes", () => {
    expect(decidePrice(comps(40), null).priceSource).toBe("comps");
    expect(decidePrice(null, null, { similar: null, kind: S(24, 10, "kind"), brandMatters: true }).priceSource).toBe("kind");
  });
});

describe("decidePrice: weak house signal", () => {
  it("3-4 similar listings spread over 2.5x lose to eBay comps", () => {
    const h: HouseInput = { similar: { basis: "similar", count: 4, low: 25, high: 256, median: 54 }, kind: null, brandMatters: true };
    expect(decidePrice(comps(80), null, h).priceSource).toBe("comps");
    // ...but are still better than nothing.
    expect(decidePrice(null, null, h).priceSource).toBe("house");
  });
});
