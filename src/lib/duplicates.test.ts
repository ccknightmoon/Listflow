import { describe, it, expect } from "vitest";
import { findDuplicates, titleSimilarity, duplicateMessage, STRONG_DUPLICATE, type DupRow } from "./duplicates";

const row = (id: string, over: Partial<DupRow> = {}): DupRow => ({ id, title: null, brand: null, size: null, photo_hash: null, ebay_listing_id: null, sold_at: null, custom_sku: null, thumbnail_url: null, ...over });
const H = "f0e1d2c3b4a59687";
const H2 = "f0e1d2c3b4a59686"; // 1 bit off

describe("duplicate catcher", () => {
  it("same cover photo = duplicate, whatever the title", () => {
    const m = findDuplicates({ title: "Something", photoHash: H }, [row("a", { photo_hash: H2, ebay_listing_id: "1", custom_sku: "1749" })]);
    expect(m[0]).toMatchObject({ id: "a", where: "live", reason: "same photo" });
    expect(duplicateMessage(m[0])).toBe("Looks like SKU 1749 (live on eBay): same photo.");
  });
  it("same brand + size + similar title", () => {
    const m = findDuplicates({ title: "Nike Hoodie Gray Swoosh Pullover", brand: "Nike", size: "L" }, [row("a", { title: "Nike Gray Swoosh Hoodie Pullover", brand: "nike", size: "L" })]);
    expect(m[0].reason).toBe("same brand, size and title");
  });
  it("different brand = no match; a near-identical title with the same brand still warns (List anyway is one tap)", () => {
    expect(findDuplicates({ title: "Dave Matthews Band 2005 Tour Tee", brand: "Gildan", size: "M" }, [row("a", { title: "Dave Matthews Band 2005 Tour Tee", brand: "Gildan", size: "L" })])).toHaveLength(1); // near-identical title still warns
    expect(findDuplicates({ title: "Nike Hoodie", brand: "Nike", size: "M" }, [row("a", { title: "Adidas Track Jacket", brand: "Adidas", size: "M" })])).toEqual([]);
  });
  it("excludes the item itself; at most 3, best first", () => {
    const rows = [row("self", { photo_hash: H }), ...["b", "c", "d", "e"].map((id) => row(id, { photo_hash: H }))];
    const m = findDuplicates({ photoHash: H }, rows, "self");
    expect(m).toHaveLength(3);
    expect(m.some((x) => x.id === "self")).toBe(false);
  });
  it("title similarity ignores filler words and punctuation", () => {
    expect(titleSimilarity("Vintage Nike Hoodie - Men's L", "nike hoodie L")).toBe(1);
    expect(titleSimilarity("", "x")).toBe(0);
  });
});

describe("what stops List", () => {
  it("same/very similar photo is strong; title-only matches only warn", () => {
    expect(findDuplicates({ photoHash: H }, [row("a", { photo_hash: H })])[0].score).toBeGreaterThanOrEqual(STRONG_DUPLICATE);
    const m = findDuplicates({ title: "Gildan Black Tee Blank", brand: "Gildan", size: "L" }, [row("b", { title: "Gildan Black Tee Plain Blank", brand: "Gildan", size: "L" })]);
    expect(m[0].score).toBeLessThan(STRONG_DUPLICATE);
  });
});
