import { describe, expect, it } from "vitest";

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
