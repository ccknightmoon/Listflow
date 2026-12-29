import { describe, it, expect } from "vitest";
import { applyQuickFacts, bumpPrice, sizeChoices, tagPhotoNumbers, type FactSource } from "./quick-facts";
import { draftPatchFor, factsOfDraft } from "./review-facts";
import type { AspectDef } from "./item-specifics";

const SIZE: AspectDef = { name: "Size", required: true, mode: "FREE_TEXT", values: ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "One Size"], cardinality: "SINGLE" } as unknown as AspectDef;
const BRAND: AspectDef = { name: "Brand", required: true, mode: "FREE_TEXT", values: [], cardinality: "SINGLE" } as unknown as AspectDef;
const DEFS = [SIZE, BRAND];
const src = (over: Partial<FactSource> = {}): FactSource => ({ brand: "Gilda", size: "L", condition: "Excellent used", title: "Vintage 90s Gilda Chicago Bears T-Shirt Men's Size L", aspects: { Brand: ["Gilda"], Size: ["L"] }, ...over });
const ok = (r: ReturnType<typeof applyQuickFacts>) => { if ("error" in r) throw new Error(r.error); return r; };

describe("applyQuickFacts", () => {
  it("size: field, eBay's specific and title move together, in eBay's words", () => {
    const r = ok(applyQuickFacts(src(), { size: "xxl" }, DEFS));
    expect(r).toMatchObject({ size: "2XL", aspects: { Size: ["2XL"] } });
    expect(r.title).toBe("Vintage 90s Gilda Chicago Bears T-Shirt Men's Size 2XL");
    expect(r.missingRequired).toEqual([]);
  });
  it("size eBay doesn't have: refused, nothing changed", () => {
    expect(applyQuickFacts(src(), { size: "banana" }, DEFS)).toHaveProperty("error");
    expect(applyQuickFacts(src(), { size: " " }, DEFS)).toHaveProperty("error");
  });
  it("brand: replaced in the title, or added up front after the era", () => {
    expect(ok(applyQuickFacts(src(), { brand: "Gildan" }, DEFS)).title).toContain("90s Gildan Chicago");
    const none = ok(applyQuickFacts(src({ brand: "Unbranded", title: "Vintage Chicago Bears T-Shirt" }), { brand: "Nutmeg" }, DEFS));
    expect(none.title).toBe("Vintage Nutmeg Chicago Bears T-Shirt");
  });
  it("blank brand = Unbranded, and the wrong brand leaves the title", () => {
    const r = ok(applyQuickFacts(src(), { brand: "" }, DEFS));
    expect(r.brand).toBe("Unbranded");
    expect(r.aspects.Brand).toEqual(["Unbranded"]);
    expect(r.title).toBe("Vintage 90s Chicago Bears T-Shirt Men's Size L");
  });
  it("never doubles a word the title already has, or cuts into a longer name", () => {
    expect(ok(applyQuickFacts(src({ brand: "Harley", title: "Harley-Davidson Tee" }), { brand: "Harley-Davidson" })).title).toBe("Harley-Davidson Tee");
    expect(ok(applyQuickFacts(src({ brand: "Nike", title: "Nike ACG Jacket" }), { brand: "Nike ACG" })).title).toBe("Nike ACG Jacket");
  });
  it("a full title still gets the right size and brand: shortened, never left wrong", () => {
    const title = "Vintage 90s Harley-Davidson Eagle Graphic T-Shirt Mens Size XL Black Made in USA";
    expect(title).toHaveLength(80);
    expect(ok(applyQuickFacts(src({ title, size: "XL" }), { size: "2XL" }, DEFS)).title).toBe("Vintage 90s Harley-Davidson Eagle Graphic T-Shirt Mens 2XL Black Made in USA");
    const t2 = ok(applyQuickFacts(src({ title: `Gilda ${"word ".repeat(14)}last` }), { brand: "Gildan Heavy Cotton" })).title;
    expect(t2.length).toBeLessThanOrEqual(80);
    expect(t2).toMatch(/^Gildan Heavy Cotton word/);
  });
  it("condition only touches the condition, and the source is never changed", () => {
    const s = src();
    const r = ok(applyQuickFacts(s, { condition: "Fair - notable flaws" }, DEFS));
    expect(r).toMatchObject({ condition: "Fair - notable flaws", title: s.title, brand: "Gilda", size: "L" });
    expect(s.aspects).toEqual({ Brand: ["Gilda"], Size: ["L"] });
  });
});

it("sizeChoices, bumpPrice, tagPhotoNumbers", () => {
  expect(sizeChoices(DEFS)).toContain("2XL");
  expect(sizeChoices(null)).toBeNull();
  expect(bumpPrice(24.99, 5)).toBe("29.99");
  expect(bumpPrice(24.99, -5)).toBe("19.99");
  expect(bumpPrice(3, -5)).toBe("0.99");
  expect(bumpPrice(null, 5)).toBe("");
  expect(tagPhotoNumbers([3, 3, 9, -1, "2", 1.5, 0], 5)).toEqual([3, 0]);
  expect(tagPhotoNumbers("3", 5)).toEqual([]);
});

describe("review facts from a saved draft", () => {
  const draft = { title: "Tee Size L", brand: "Nike", size: "L", condition: "Excellent used", flaws: "", description: "Nike tee, size Large.", photo_urls: ["a", "b"], item_specifics: { categoryId: "1", aspects: { Size: ["L"] }, measurements: [{ key: "pitToPit" as const, inches: 22, approx: false }], mixedPhotos: true }, updated_at: "t1" };
  it("shows measurements and photos, no empty flaws line", () => {
    const f = factsOfDraft(draft);
    expect(f.measurements).toMatch(/22/);
    expect(f).toMatchObject({ flaws: null, photos: ["a", "b"], size: "L" });
  });
  it("saves only what changed, keeps the other saved specifics, and guards against another edit", () => {
    const p = draftPatchFor(draft, ok(applyQuickFacts({ ...draft, aspects: draft.item_specifics.aspects }, { size: "XL" }, DEFS)));
    expect(p).toMatchObject({ size: "XL", title: "Tee Size XL", expectedUpdatedAt: "t1", itemSpecifics: { categoryId: "1", mixedPhotos: true, aspects: { Size: ["XL"] } } });
    expect(p).not.toHaveProperty("brand");
    expect(p.description).toBe("Nike tee, size XL.");
  });
});
