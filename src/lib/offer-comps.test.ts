import { describe, it, expect } from "vitest";
import { offerComps, summarizeComps, sizeBand, distinctiveWords, realBrand, genderOf, conditionClass, type CompSale, type CompQuery } from "./offer-comps";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
let n = 0;
const sale = (p: Partial<CompSale> & { title: string; price: number }): CompSale => ({
  listingId: String(100000000 + ++n), soldAt: daysAgo(10), brand: null, itemType: null, size: null, ...p,
});
const q = (p: Partial<CompQuery> & { title: string }): CompQuery => ({ itemId: "999999999", brand: null, itemType: null, size: null, ...p });

const carharttJacket = q({ title: "Vintage Carhartt Detroit Duck Jacket Brown Blanket Lined L", brand: "Carhartt", itemType: "Jacket", size: "L" });

describe("helpers", () => {
  it("treats blank brands as no brand", () => {
    expect(realBrand("Gildan")).toBeNull();
    expect(realBrand("Unbranded")).toBeNull();
    expect(realBrand("Harley-Davidson")).toBe("harley davidson");
  });
  it("ignores filler, colour, size and brand words", () => {
    expect([...distinctiveWords("Vintage 90s Carhartt Graphic Tee Black XL Detroit Duck", "Carhartt")].sort()).toEqual(["detroit", "duck"]);
  });
  it("groups sizes", () => {
    expect(sizeBand("L", "tee")).toBe("ml");
    expect(sizeBand("XL", "tee")).toBe("xl");
    expect(sizeBand("XXL", "tee")).toBe("2xl");
    expect(sizeBand("3XL", "tee")).toBe("big");
    expect(sizeBand("4XLT", "tee")).toBe("big");
    expect(sizeBand("32x30", "jeans")).toBe("w32");
    expect(sizeBand("Youth L", "tee")).toBe("kids");
  });
  it("reads men's/women's/kids and new vs used", () => {
    expect(genderOf("Women's Nike Hoodie")).toBe("w");
    expect(genderOf("Men's Nike Hoodie")).toBe("m");
    expect(genderOf("Nike Hoodie Youth M")).toBe("k");
    expect(conditionClass("New with tags")).toBe("new");
    expect(conditionClass("Pre-owned")).toBe("used");
    expect(conditionClass(null, "NWT Nike Hoodie")).toBe("new");
  });
});

describe("offerComps: same item", () => {
  it("matches the same brand, kind, size group and 2+ real words", () => {
    const sales = [
      sale({ title: "Carhartt Detroit Duck Jacket Blanket Lined Brown Large", brand: "Carhartt", itemType: "Coat", size: "Large", price: 55 }),
      sale({ title: "Carhartt Detroit Jacket Duck Canvas M", brand: "Carhartt", itemType: "Jacket", size: "M", price: 48, soldAt: daysAgo(30) }),
      sale({ title: "Carhartt Detroit Duck Jacket Tan L", brand: "Carhartt", itemType: "Jacket", size: "L", price: 45, soldAt: daysAgo(60) }),
    ];
    const r = offerComps(carharttJacket, sales, NOW);
    expect(r.tier).toBe("item");
    expect(r.confidence).toBe("sure");
    expect(r.summary).toMatchObject({ count: 3, low: 45, high: 55, median: 48 });
    expect(r.matches[0].reasons).toContain("same brand: Carhartt");
    expect(r.ruleLabel).toContain("same item");
  });

  it("one sale is shown as single, never as numbers", () => {
    const r = offerComps(carharttJacket, [sale({ title: "Carhartt Detroit Duck Jacket L", brand: "Carhartt", itemType: "Jacket", size: "L", price: 50 })], NOW);
    expect(r.tier).toBeNull();
    expect(r.summary).toBeNull();
    expect(r.single?.price).toBe(50);
  });

  it("without a real brand needs 3+ shared words and a brandless past sale", () => {
    const tee = q({ title: "Vintage 1994 Mardi Gras New Orleans Jazz Fest Tee XL", brand: "Gildan", itemType: "T-Shirt", size: "XL" });
    const sales = [
      sale({ title: "1994 Mardi Gras New Orleans Tee XL", brand: "Hanes", itemType: "T-Shirts", size: "XL", price: 30 }),
      sale({ title: "Mardi Gras 1994 New Orleans Single Stitch Tee", brand: null, itemType: "T-Shirt", size: "XL", price: 28 }),
      sale({ title: "Mardi Gras Tee XL", brand: null, itemType: "T-Shirt", size: "XL", price: 15 }), // only 2 words
    ];
    const r = offerComps(tee, sales, NOW);
    expect(r.tier).toBe("item");
    expect(r.summary?.count).toBe(2);
    expect(r.confidence).toBe("rough");
  });
});

describe("offerComps: same brand and kind", () => {
  const hoodie = q({ title: "Nike Center Swoosh Hoodie Grey M", brand: "Nike", itemType: "Hoodie", size: "M" });
  it("needs 3 sales of the same brand and kind", () => {
    const two = [
      sale({ title: "Nike Spellout Sweatshirt Black L", brand: "Nike", itemType: "Sweatshirt", size: "L", price: 26 }),
      sale({ title: "Nike Hoodie Navy S", brand: "Nike", itemType: "Hoodie", size: "S", price: 31 }),
    ];
    expect(offerComps(hoodie, two, NOW).tier).toBeNull();
    const three = [...two, sale({ title: "Nike Tech Fleece Hoodie", brand: "Nike", itemType: "Hoodie", size: "XL", price: 35 })];
    const r = offerComps(hoodie, three, NOW);
    expect(r.tier).toBe("brandKind");
    expect(r.confidence).toBe("rough");
    expect(r.summary?.median).toBe(31);
  });

  it("never counts the same brand in a different kind (beanie vs jacket)", () => {
    const sales = [1, 2, 3, 4].map((i) => sale({ title: `Carhartt Beanie Watch Hat ${i}`, brand: "Carhartt", itemType: "Hat", price: 15 }));
    const r = offerComps(carharttJacket, sales, NOW);
    expect(r.tier).toBeNull();
    expect(r.nearMisses[0].why).toContain("different kind");
  });

  it("never matches blank brands to each other as a brand", () => {
    const tee = q({ title: "Gildan Blank Tee Black L", brand: "Gildan", itemType: "T-Shirt", size: "L" });
    const sales = [1, 2, 3, 4].map((i) => sale({ title: `Gildan Tee Event ${i}`, brand: "Gildan", itemType: "T-Shirt", price: 12 }));
    expect(offerComps(tee, sales, NOW).tier).toBeNull();
  });

  it("doesn't find a short brand inside other words (Lee in Sleeve)", () => {
    const jeans = q({ title: "Lee Riders Jeans 32x30", brand: "Lee", itemType: "Jeans", size: "32x30" });
    const sales = [1, 2, 3].map(() => sale({ title: "Long Sleeve Jeans Jacket", brand: null, itemType: "Jeans", size: "32x30", price: 20 }));
    expect(offerComps(jeans, sales, NOW).tier).toBeNull();
  });

  it("takes a long brand from a past sale's title when its brand wasn't saved", () => {
    const sales = [1, 2, 3].map((i) => sale({ title: `Vintage Carhartt Chore Coat ${i}`, brand: null, itemType: "Jacket", price: 40 + i }));
    expect(offerComps(carharttJacket, sales, NOW).tier).toBe("brandKind");
  });

  it("requires the same size group where size changes the price", () => {
    const big = q({ title: "Harley Davidson Tee Daytona 3XL", brand: "Harley-Davidson", itemType: "T-Shirt", size: "3XL" });
    const small = [1, 2, 3].map(() => sale({ title: "Harley Davidson Eagle Tee", brand: "Harley Davidson", itemType: "T-Shirt", size: "S", price: 25 }));
    const r = offerComps(big, small, NOW);
    expect(r.tier).toBeNull();
    expect(r.nearMisses[0].why).toContain("size");
  });

  it("ignores size for ordinary S-XL", () => {
    const sales = ["S", "XL", "M"].map((s) => sale({ title: "Nike Hoodie", brand: "Nike", itemType: "Hoodie", size: s, price: 30 }));
    expect(offerComps(hoodie, sales, NOW).tier).toBe("brandKind");
  });

  it("keeps kids, women's and men's apart", () => {
    const sales = [1, 2, 3].map(() => sale({ title: "Nike Hoodie Youth", brand: "Nike", itemType: "Hoodie", size: "Youth L", price: 18 }));
    expect(offerComps(hoodie, sales, NOW).tier).toBeNull();
  });

  it("never compares new with tags to used", () => {
    const nwt = { ...hoodie, condition: "New with tags" };
    const sales = [1, 2, 3].map(() => sale({ title: "Nike Hoodie", brand: "Nike", itemType: "Hoodie", condition: "Pre-owned", price: 25 }));
    expect(offerComps(nwt, sales, NOW).tier).toBeNull();
  });
});

describe("offerComps: what's left out", () => {
  const base = { brand: "Nike", itemType: "Hoodie" } as const;
  const hoodie = q({ title: "Nike Hoodie M", brand: "Nike", itemType: "Hoodie", size: "M" });
  it("leaves out lots, refunds, the item itself, sales over 12 months old, and repeats", () => {
    const sales = [
      sale({ ...base, title: "Lot of 5 Nike Hoodies", price: 80 }),
      sale({ ...base, title: "Nike Hoodie", price: 30, refunded: true }),
      sale({ ...base, title: "Nike Hoodie", price: 30, listingId: "999999999" }),
      sale({ ...base, title: "Nike Hoodie", price: 30, soldAt: daysAgo(400) }),
      sale({ ...base, title: "Nike Hoodie", price: 30, listingId: "555", soldAt: daysAgo(5) }),
      sale({ ...base, title: "Nike Hoodie", price: 30, listingId: "555", soldAt: daysAgo(50) }),
      sale({ ...base, title: "Nike Hoodie", price: 32 }),
    ];
    const r = offerComps(hoodie, sales, NOW);
    expect(r.tier).toBeNull(); // only 2 usable sales
  });

  it("approximate older prices only fill same item, and never make it sure", () => {
    const sales = [
      sale({ title: "Carhartt Detroit Duck Jacket L", brand: "Carhartt", itemType: "Jacket", size: "L", price: 50 }),
      sale({ title: "Carhartt Detroit Duck Jacket XL", brand: "Carhartt", itemType: "Jacket", size: "L", price: 46, approx: true }),
      sale({ title: "Carhartt Detroit Duck Jacket", brand: "Carhartt", itemType: "Jacket", size: "L", price: 52, approx: true }),
    ];
    const r = offerComps(carharttJacket, sales, NOW);
    expect(r.tier).toBe("item");
    expect(r.confidence).toBe("rough");
  });

  it("shows nothing when prices are too spread", () => {
    const sales = [12, 45, 50].map((p) => sale({ title: "Nike Hoodie", brand: "Nike", itemType: "Hoodie", price: p }));
    const r = offerComps(hoodie, sales, NOW);
    expect(r.tier).toBeNull();
    expect(r.emptyReason).toContain("very different prices");
  });

  it("drops odd prices once there are 5+", () => {
    const sales = [30, 32, 28, 31, 120].map((p) => sale({ title: "Nike Hoodie", brand: "Nike", itemType: "Hoodie", price: p }));
    const r = offerComps(hoodie, sales, NOW);
    expect(r.summary?.count).toBe(4);
    expect(r.summary?.high).toBe(32);
  });

  it("kind-only is an info line for unbranded items, never the comparison", () => {
    const tee = q({ title: "Blank Black Tee L", brand: null, itemType: "T-Shirt", size: "L" });
    const sales = [18, 20, 22, 24, 26].map((p, i) => sale({ title: `Event Tee ${i}`, itemType: "T-Shirt", price: p }));
    const r = offerComps(tee, sales, NOW);
    expect(r.tier).toBeNull();
    expect(r.kindLine).toMatchObject({ count: 5, median: 22, kindLabel: "T-shirts" });
  });
});

describe("summarizeComps", () => {
  it("adds the middle half with 5+", () => {
    expect(summarizeComps([20, 25, 30, 35, 40].map((price) => ({ price })))?.summary).toMatchObject({ median: 30, p25: 25, p75: 35 });
  });
});
