import { describe, expect, it } from "vitest";
import { mergeReread, rereadPhotos, rereadReason, settleFromClues, tagSeen } from "./size-reread";
import { assessConfidence } from "./confidence";

// Sel's Slayer tee (Dec 18, 2026): Hanes tag "ADULT 2XL (50-52)(2TG/2XG)", faded.
const slayer = (over: Record<string, unknown> = {}) => ({
  itemType: "T-Shirt", brand: "Hanes", size: "", sizeTagPhoto: 2,
  tag: { brand: "Hanes", size: "", sizeLine: "" }, tagText: "Hanes HEAVYWEIGHT 100% PRESHRUNK COTTON MADE IN HONDURAS",
  measurements: { pitToPit: "25.25 approx", length: "29.5" }, ...over,
});

describe("settleFromClues", () => {
  it("fixes a misread XL from the chest range and codes", () => {
    const v = settleFromClues(slayer({ size: "XL", tag: { brand: "Hanes", size: "XL", sizeLine: "ADULT XL (50-52)(2TG/2XG)" } }));
    expect(v.size).toBe("2XL");
    expect((v.tag as { size: string }).size).toBe("2XL");
    expect(v.sizeNote).toMatch(/first read as XL/);
  });
  it("leaves a plain read alone", () => {
    const v = settleFromClues(slayer({ size: "L", tag: { brand: "Hanes", size: "L" } }));
    expect(v.size).toBe("L");
    expect(v.sizeNote).toBeUndefined();
  });
});

describe("rereadReason", () => {
  it("asks for a closer look when a tag was seen but no size read", () => {
    expect(rereadReason(slayer())).toBe("size not read");
  });
  it("no tag at all: nothing to re-read (size comes from the tape)", () => {
    const v = slayer({ brand: "", tag: {}, tagText: "" });
    expect(tagSeen(v)).toBe(false);
    expect(rereadReason(v)).toBeNull();
  });
  it("tape a size off", () => {
    expect(rereadReason(slayer({ size: "M", tag: { brand: "Hanes", size: "M" } }))).toBe("tape says another size");
    expect(rereadReason(slayer({ size: "XL", tag: { brand: "Hanes", size: "XL" } }))).toBeNull();
  });
});

describe("rereadPhotos", () => {
  it("size-tag photo first, then the tag finder's", () => {
    expect(rereadPhotos({ sizeTagPhoto: 2 }, 10, [5, 2, 7])).toEqual([2, 5]);
    expect(rereadPhotos({ sizeTagPhoto: -1 }, 10, [4])).toEqual([4]);
    expect(rereadPhotos({}, 10, null)).toEqual([]);
  });
});

describe("mergeReread", () => {
  it("takes the closer look's 2XL", () => {
    const v = mergeReread(slayer(), { sizeLine: "ADULT 2XL (50-52)(2TG/2XG)", size: "2XL", readable: true });
    expect(v.size).toBe("2XL");
    expect(v.sizeNote).toMatch(/closer look/);
  });
  it("clues beat the letter in the closer look too", () => {
    expect(mergeReread(slayer(), { sizeLine: "ADULT XL (50-52)(2TG/2XG)", size: "XL", readable: true }).size).toBe("2XL");
  });
  it("unreadable: changes nothing", () => {
    const v = mergeReread(slayer(), { sizeLine: "", size: "", readable: false });
    expect(v.size).toBe("");
    expect(v.sizeUnreadable).toBe(true);
  });
  it("unsure letter with no clues is not taken", () => {
    expect(mergeReread(slayer(), { sizeLine: "", size: "XL", readable: false }).size).toBe("");
  });
});

describe("confidence", () => {
  it("a tag whose size couldn't be read is shown on the card", () => {
    const c = assessConfidence({ issues: ["Couldn't read the size on the tag, so Size XL is a guess from the measurements (25.25\" pit to pit). Check the tag photo."], brandFromTag: true, sizeFromTag: false, hasMeasurements: true });
    expect(c.reasons.find((r) => r.field === "Size")?.points).toBe(20);
  });
  it("a size fixed from the tag's chest range costs nothing", () => {
    const c = assessConfidence({ issues: ["Size 2XL from the tag's chest range and size codes (first read as XL)."], brandFromTag: true, sizeFromTag: true });
    expect(c.reasons).toEqual([]);
  });
});

import { dropGuessedSize } from "./size-reread";
describe("dropGuessedSize", () => {
  it("drops a men's top size with no tag size behind it", () => {
    expect(dropGuessedSize({ size: "M", itemType: "T-Shirt", measurements: { pitToPit: 22.5 }, tag: {} }).size).toBe("");
  });
  it("keeps a tag size, women's items and items without a tape", () => {
    expect(dropGuessedSize({ size: "M", tag: { size: "M" }, measurements: { pitToPit: 22.5 } }).size).toBe("M");
    expect(dropGuessedSize({ size: "M", itemType: "Women's Top", measurements: { pitToPit: 18 } }).size).toBe("M");
    expect(dropGuessedSize({ size: "M", itemType: "T-Shirt" }).size).toBe("M");
  });
});

import { rereadReason } from "./size-reread";
describe("rereadReason reads numeric tape values", () => {
  it("a faded 2XL read as XL with a 27.5\" chest gets a second look", () => {
    expect(rereadReason({ tag: { brand: "Hanes", size: "XL" }, measurements: { pitToPit: 27.5 } })).toBe("tape says another size");
  });
});
