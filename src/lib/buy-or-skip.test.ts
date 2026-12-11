import { describe, expect, it } from "vitest";
import { buyOrSkip, matchItemType, parseBuyQuery } from "./buy-or-skip";
import type { OwnSale } from "./own-sales-pricing";

const now = Date.parse("2026-12-10T00:00:00Z");
const sale = (price: number, days: number, extra: Partial<OwnSale> = {}): OwnSale => ({
  listingId: String(Math.random()), title: "Harley Davidson Tee Eagle", price, soldAt: new Date(now - 5 * 86_400_000).toISOString(),
  listedAt: new Date(now - (5 + days) * 86_400_000).toISOString(), brand: "Harley-Davidson", itemType: "T-Shirts", size: "L", ...extra,
});
const liveItem = (days: number, brand = "Harley-Davidson") => ({ title: "Harley Davidson Tee", brand, itemType: "T-Shirts", price: 30, listedAt: new Date(now - days * 86_400_000).toISOString() });
const q = { brand: "Harley-Davidson", kind: "tee", words: "" };

describe("buyOrSkip", () => {
  it("buy: sells well and fast", () => {
    const a = buyOrSkip(q, [sale(35, 10), sale(40, 20), sale(30, 15)], [liveItem(30)], now);
    expect(a.verdict).toBe("buy");
    expect(a.sold?.median).toBe(35);
    expect(a.liveSimilar).toBe(1);
    expect(a.sellThrough).toBe(0.75);
  });
  it("skip: cheap sellers", () => {
    expect(buyOrSkip(q, [sale(8, 10), sale(9, 10)], [], now).verdict).toBe("skip");
  });
  it("skip: many sitting, none sold", () => {
    expect(buyOrSkip(q, [], [liveItem(100), liveItem(120), liveItem(150)], now).verdict).toBe("skip");
  });
  it("maybe: sells but slowly", () => {
    expect(buyOrSkip(q, [sale(30, 120), sale(30, 100)], [], now).verdict).toBe("maybe");
  });
  it("unknown: no data", () => {
    const a = buyOrSkip({ brand: "Nike", kind: "", words: "" }, [sale(30, 10)], [], now);
    expect(a.verdict).toBe("unknown");
  });
  it("other brands don't count", () => {
    expect(buyOrSkip(q, [], [liveItem(100, "Nike"), liveItem(100, "Nike"), liveItem(100, "Nike")], now).liveSimilar).toBe(0);
  });
});

describe("helpers", () => {
  it("matchItemType uses the seller's spelling", () => {
    expect(matchItemType("hoodie", ["Hoodies", "T-Shirts"])).toBe("Hoodies");
    expect(matchItemType("t-shirt", ["Hoodies", "T-Shirts"])).toBe("T-Shirts");
    expect(matchItemType("vest", ["Hoodies"])).toBe("vest");
    expect(matchItemType("tee", ["Hoodies", "T-Shirts"])).toBe("T-Shirts");
    expect(matchItemType("jacket", ["Coats & Jackets"])).toBe("Coats & Jackets");
  });
  it("parseBuyQuery", () => {
    expect(parseBuyQuery({})).toBeNull();
    expect(parseBuyQuery({ brand: " <b>Nike</b> " })).toEqual({ brand: "Nike", kind: "", words: "" });
  });
});
