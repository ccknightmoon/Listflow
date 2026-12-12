import { describe, it, expect } from "vitest";
import { mergeAspects, detectSizeType, isExtendedSize, type AspectDef } from "./item-specifics";
import { isSizeLikeBrand } from "./title-subject";
import { titleIssues } from "./seo-title";

const def = (name: string, values: string[] = [], required = false): AspectDef => ({ name, values, required, multi: false, mode: values.length ? "SELECTION_ONLY" : "FREE_TEXT" } as unknown as AspectDef);
const defs = [def("Brand", [], true), def("Size", ["S", "M", "L", "XL", "2XL", "3XL", "4XL"], true), def("Size Type", ["Regular", "Big & Tall", "Plus", "Petite"], true), def("Department", ["Men", "Women", "Unisex Adult"], true)];

describe("Size Type follows the size (Dec 12: 3XL refused with Regular)", () => {
  it("3XL and up get Big & Tall (men) or Plus (women), never Regular", () => {
    expect(mergeAspects([{ Size: ["3XL"], "Size Type": ["Regular"], Department: ["Men"] }], defs).aspects["Size Type"]).toEqual(["Big & Tall"]);
    expect(mergeAspects([{ Size: ["3XL"], "Size Type": ["Regular"], Department: ["Women"] }], defs).aspects["Size Type"]).toEqual(["Plus"]);
    expect(mergeAspects([{ Size: ["2XL"], "Size Type": ["Regular"] }], defs).aspects["Size Type"]).toEqual(["Regular"]);
    expect(mergeAspects([{ Size: ["3XL"], "Size Type": ["Petite"] }], defs).aspects["Size Type"]).toEqual(["Petite"]);
    expect(detectSizeType("XXXL", "Whitechapel T-Shirt Size 3XL")).toBe("Big & Tall");
    expect(isExtendedSize("XXXL")).toBe(true);
    expect(isExtendedSize("XXL")).toBe(false);
  });
});

describe("size labels are never the brand (Dec 12: Brand XXX)", () => {
  it("spots size labels, keeps real brands", () => {
    for (const b of ["XXX", "XL", "xxl", "3XL", "2X", "Size L", "L", "OSFA", "38", "XL Tall"]) expect(isSizeLikeBrand(b)).toBe(true);
    for (const b of ["Harley-Davidson", "Carhartt", "Xhilaration", "Lee", "Levi's", "'47", "Polo Ralph Lauren"]) expect(isSizeLikeBrand(b)).toBe(false);
  });
  it("is sent as Unbranded and gives no title warning", () => {
    expect(mergeAspects([{ Brand: ["XXX"], Size: ["3XL"] }], defs).aspects["Brand"]).toEqual(["Unbranded"]);
    expect(titleIssues("Music Whitechapel Graphic Skull Metal Band T-Shirt Size 3XL Black", { Brand: ["XXX"], Size: ["3XL"] })).not.toContain("Title doesn't mention the brand (XXX).");
  });
});
