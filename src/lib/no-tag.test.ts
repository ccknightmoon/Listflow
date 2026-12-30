import { describe, expect, it } from "vitest";
import { noTagFill } from "./no-tag";

describe("no tag: required fields never left empty when the item says it (Dec 12)", () => {
  const def = (name: string, values: string[], required = true) => ({ name, required, mode: "SELECTION_ONLY", values, valuesTruncated: false }) as unknown as import("@/lib/item-specifics").AspectDef;
  it("Unisex Adults sweatshirt: size from the tape, Size Type Regular, Style from the title", async () => {
    const { noTagFill } = await import("./no-tag");
    const defs = [def("Size", ["S", "M", "L", "XL", "2XL"]), def("Size Type", ["Regular", "Big & Tall"]), def("Style", ["Hoodie", "Pullover", "Sweatshirt"]), def("Department", ["Men", "Unisex Adults"])];
    const r = noTagFill({ Department: ["Unisex Adults"] }, defs, { brandFromTag: false, sizeFromTag: false, kind: "top", title: "Bermuda Dunes Graphic Embroidered Sweatshirt", itemType: "Sweatshirt", measurements: [{ key: "pitToPit", inches: 23.5 }] as never });
    expect(r.aspects["Size"]).toEqual(["L"]);
    expect(r.aspects["Size Type"]).toEqual(["Regular"]);
    expect(r.aspects["Style"]).toEqual(["Sweatshirt"]);
  });
  it("closest size when between sizes, within 2 inches", async () => {
    const { nearestLetter } = await import("./no-tag");
    expect(nearestLetter(25.6, false)).toBe("XL");
    expect(nearestLetter(40, false)).toBeNull();
  });
  it("valueFromWords: longest whole-word match, plural ok, skips Other", async () => {
    const { valueFromWords } = await import("./no-tag");
    expect(valueFromWords(["Shirt", "T-Shirt", "Other"], " graphic t-shirts tee ")).toBe("T-Shirt");
    expect(valueFromWords(["Hoodie"], " hoodies ")).toBe("Hoodie");
    expect(valueFromWords(["Coat"], " coats and other ")).toBe("Coat");
    expect(valueFromWords(["Coat"], " coaster ")).toBeNull();
  });
});

describe("real eBay category 155183 (men's activewear hoodies & sweatshirts, Dec 12)", () => {
  // Required fields as eBay sends them (Style and Size are FREE_TEXT with suggested values).
  const defs = [
    { name: "Brand", required: true, mode: "FREE_TEXT", values: ["Unbranded"], valuesTruncated: true },
    { name: "Type", required: true, mode: "FREE_TEXT", values: ["Hoodie", "Sweatshirt"], valuesTruncated: false },
    { name: "Size Type", required: true, mode: "SELECTION_ONLY", values: ["Regular", "Big & Tall"], valuesTruncated: false },
    { name: "Size", required: true, mode: "FREE_TEXT", values: ["XS", "S", "M", "L", "XL", "2XL"], valuesTruncated: false },
    { name: "Department", required: true, mode: "SELECTION_ONLY", values: ["Men", "Teens", "Unisex Adults"], valuesTruncated: false },
    { name: "Style", required: true, mode: "FREE_TEXT", values: ["Athleisure", "Basic", "Casual", "Full Zip", "Pullover", "Vintage"], valuesTruncated: false },
  ] as unknown as import("@/lib/item-specifics").AspectDef[];
  it("the purple Bermuda Dunes sweatshirt completes on its own", async () => {
    const { noTagFill } = await import("./no-tag");
    const { assessConfidence } = await import("./confidence");
    const r = noTagFill({ Department: ["Unisex Adults"], Type: ["Sweatshirt"], Color: ["Purple"] }, defs, { brandFromTag: false, sizeFromTag: false, kind: "top", title: "Bermuda Dunes Golf Embroidered Sweatshirt", itemType: "Sweatshirt", measurements: [{ key: "pitToPit", inches: 23 }] as never });
    expect(r.aspects["Brand"]).toEqual(["Unbranded"]);
    expect(r.aspects["Size"]).toEqual(["M"]);
    expect(r.aspects["Size Type"]).toEqual(["Regular"]);
    expect(r.aspects["Style"]).toEqual(["Pullover"]);
    const c = assessConfidence({ issues: r.notes, missingRequired: [], brandFromTag: false, brandUnbranded: true, sizeFromTag: false });
    expect(c.reasons).toEqual([]);
    expect(c.ready).toBe(true);
  });
});

describe("required fabric fills itself (Dec 12, Carhartt jacket)", () => {
  const materials = ["Acrylic", "Cotton", "Cotton Blend", "Faux Leather", "Leather", "Nylon", "Polyester", "Wool"];
  const defs = [
    { name: "Outer Shell Material", required: true, mode: "FREE_TEXT", values: materials },
    { name: "Brand", required: true, mode: "FREE_TEXT", values: ["Unbranded", "Carhartt"] },
  ] as unknown as Parameters<typeof noTagFill>[1];
  const ctx = (title: string, material: string | null = null) => ({ brandFromTag: true, sizeFromTag: true, kind: "outerwear", title, itemType: "Jacket", measurements: [], material });
  it("rain jacket with nothing read -> Polyester, with a note", () => {
    const r = noTagFill({ Brand: ["Carhartt"] }, defs, ctx("Carhartt Super Dux Jacket Rain Defender Workwear Men's Size XL Black"));
    expect(r.aspects["Outer Shell Material"]).toEqual(["Polyester"]);
    expect(r.notes.join(" ")).toMatch(/Check the care tag/);
  });
  it("the AI's own fabric read wins", () => {
    expect(noTagFill({ Brand: ["Carhartt"] }, defs, ctx("Carhartt Jacket", "Nylon")).aspects["Outer Shell Material"]).toEqual(["Nylon"]);
  });
  it("leather and denim", () => {
    expect(noTagFill({ Brand: ["x"] }, defs, ctx("Candies Leather Moto Jacket")).aspects["Outer Shell Material"]).toEqual(["Leather"]);
    expect(noTagFill({ Brand: ["x"] }, defs, ctx("Levi's Denim Trucker Jacket")).aspects["Outer Shell Material"]).toEqual(["Cotton"]);
  });
});

describe("tag seen but size unreadable (Dec 18, 2026)", () => {
  it("says the tag couldn't be read instead of 'no size tag'", async () => {
    const { noTagFill } = await import("./no-tag");
    const defs = [{ name: "Size", required: true, mode: "SELECTION_ONLY", values: ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "6XL"], valuesTruncated: false }] as never;
    const r = noTagFill({ Department: ["Men"] }, defs, { brandFromTag: true, sizeFromTag: false, tagSeen: true, kind: "top", title: "Slayer T-Shirt", itemType: "T-Shirt", measurements: [{ key: "pitToPit", inches: 25.25 }] as never });
    expect(r.aspects.Size).toEqual(["XL"]);
    expect(r.notes[0]).toMatch(/^Couldn't read the size on the tag, so Size XL is a guess/);
  });
});
