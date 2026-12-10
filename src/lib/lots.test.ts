import { describe, it, expect } from "vitest";
import { buildLotDraft, isLotCandidate, lotPhotos, lotPrice, lotProblems, lotSkuField, lotTitle, suggestLots, worstCondition, lotIncludedLines, parseLotItems, EBAY_SKU_MAX, type LotPiece } from "@/lib/lots";
import { listingDescriptionHtml } from "@/lib/item-specifics";
import { parseSpeedSettings, speedPatch } from "@/lib/speed-settings";

const tee = (id: string, over: Partial<LotPiece> = {}): LotPiece => ({
  id, title: `Band Tee ${id}`, item_type: "T-Shirts", size: "L", brand: "Gildan", color: "Black", condition: "Excellent used",
  suggested_price: 8, photo_urls: [`https://x/${id}-1.jpg`, `https://x/${id}-2.jpg`, `https://x/${id}-3.jpg`], custom_sku: id,
  item_specifics: { aspects: { Size: ["L"], Department: ["Men"], Theme: ["Band", "Music"], Brand: ["Gildan"], Vintage: ["Yes"] }, categoryId: "15687", measurements: [{ key: "pitToPit", inches: 21, approx: false }] },
  vintage: "Yes", ...over,
});

describe("lot ideas", () => {
  it("tags only items priced under the line", () => {
    expect(isLotCandidate(8, 10)).toBe(true);
    expect(isLotCandidate(10, 10)).toBe(false);
    expect(isLotCandidate(null, 10)).toBe(false);
    expect(isLotCandidate(5, 0)).toBe(false);
  });
  it("groups same kind + size, 2 to 12, never a group of 1", () => {
    const items = [
      ...Array.from({ length: 13 }, (_, i) => ({ id: `a${i}`, price: 5, itemType: "T-Shirts", size: "L" })),
      { id: "b1", price: 5, itemType: "T-Shirts", size: "M" },
      { id: "c1", price: 50, itemType: "T-Shirts", size: "L" },
    ];
    const lots = suggestLots(items, 10);
    expect(lots.map((l) => l.length)).toEqual([7, 6]);
    expect(lots.flat().some((x) => x.id === "b1" || x.id === "c1")).toBe(false);
  });
  it("explains why drafts can't be one lot", () => {
    expect(lotProblems([tee("1")])[0]).toMatch(/at least 2/);
    expect(lotProblems([tee("1"), tee("2", { size: "M" })]).join(" ")).toMatch(/same size/);
    expect(lotProblems([tee("1"), tee("2", { item_type: "Hoodies & Sweatshirts" })]).join(" ")).toMatch(/same kind/);
    expect(lotProblems([tee("1"), tee("2", { ebay_listing_id: "123" })]).join(" ")).toMatch(/already on eBay/);
    expect(lotProblems([tee("1"), tee("2")])).toEqual([]);
  });
  it("reads the $ line setting (default 10, 0 = off)", () => {
    expect(parseSpeedSettings(null).lotUnder).toBe(10);
    expect(parseSpeedSettings({ lotUnder: 0 }).lotUnder).toBe(0);
    expect(speedPatch({ lotUnder: 12.5 })).toEqual({ values: { lotUnder: 12.5 } });
    expect("error" in speedPatch({ lotUnder: -1 })).toBe(true);
  });
});

describe("lot SKU (eBay's private Custom label, max 50)", () => {
  it("joins every piece's SKU", () => {
    expect(lotSkuField(["101", "102", null, "110"])).toBe("101+102+110");
    expect(lotSkuField([null, ""])).toBeNull();
  });
  it("compresses long numeric runs and always fits 50", () => {
    const skus = Array.from({ length: 12 }, (_, i) => String(1001 + i));
    expect(lotSkuField(skus)).toBe("1001-1012");
    const mixed = Array.from({ length: 12 }, (_, i) => `BOX${i}-SHELF${i}`);
    const out = lotSkuField(mixed)!;
    expect(out.length).toBeLessThanOrEqual(EBAY_SKU_MAX);
    expect(out).toMatch(/more$/);
  });
});

describe("lot draft", () => {
  const pieces = [tee("101"), tee("102", { condition: "Good - minor flaws", flaws: "small hole" }), tee("103", { suggested_price: 6 })];
  it("title says what's in it, max 80", () => {
    const t = lotTitle(pieces);
    expect(t).toBe("Lot of 3 Vintage Gildan Men's Band T-Shirts Size L");
    expect(lotTitle(Array.from({ length: 12 }, (_, i) => tee(String(i), { brand: "Some Extremely Long Brand Name Company Ltd" }))).length).toBeLessThanOrEqual(80);
  });
  it("price is 80% of the pieces, ends in .99, floor below it", () => {
    expect(lotPrice(pieces)).toEqual({ price: 17.99, floor: 14.39 });
  });
  it("uses the weakest condition", () => {
    expect(worstCondition(["Excellent used", "Good - minor flaws", "New with tags"])).toBe("Good - minor flaws");
  });
  it("shows every piece's cover first, max 24 photos", () => {
    expect(lotPhotos(pieces).slice(0, 3)).toEqual(["https://x/101-1.jpg", "https://x/102-1.jpg", "https://x/103-1.jpg"]);
    expect(lotPhotos(Array.from({ length: 12 }, (_, i) => tee(String(i)))).length).toBe(24);
  });
  it("keeps every SKU off the title and the buyer's description", () => {
    const d = buildLotDraft(pieces, () => 6);
    expect(d.custom_sku).toBe("101+102+103");
    expect(d.title).not.toMatch(/101|102|103/);
    expect(d.package_override).toEqual({ weightOz: 20 });
    expect(d.item_specifics.aspects.Size).toEqual(["L"]);
    expect(d.item_specifics.aspects.Brand).toEqual(["Gildan"]);
    const html = listingDescriptionHtml({ ...d, lot_items: d.lot_items }, d.item_specifics.aspects, [], null);
    expect(html).toContain("What&#x27;s included".replace("&#x27;", "'"));
    expect(html).toContain("Band Tee 102. Size L. Pit to pit: 21");
    expect(html).toContain("Flaws: small hole");
    expect(html).not.toMatch(/SKU|101\+|\b103\b(?!\.)/);
  });
  it("mixed brands become Assorted", () => {
    const d = buildLotDraft([tee("1"), tee("2", { brand: "Hanes", item_specifics: { aspects: { Brand: ["Hanes"], Size: ["L"] } } })]);
    expect(d.brand).toBe("Assorted");
    expect(d.item_specifics.aspects.Brand).toEqual(["Assorted"]);
    expect(d.package_override).toBeNull();
  });
  it("stored lot items parse defensively", () => {
    expect(parseLotItems("x")).toEqual([]);
    expect(lotIncludedLines(parseLotItems([{ id: "a", title: "Tee", size: "M", measurements: [] }]))).toEqual(["Tee. Size M"]);
  });
});
