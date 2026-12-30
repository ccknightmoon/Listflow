import { describe, expect, it } from "vitest";
import { checkTagSize, sizeClues, tapeDisagrees } from "./size-line";

describe("sizeClues", () => {
  it("reads all three clues on a Hanes line", () => {
    expect(sizeClues("ADULT 2XL (50-52)(2TG/2XG)")).toMatchObject({ letter: "2XL", chest: "2XL", intl: "2XL", kids: false });
  });
  it("reads XL lines", () => {
    expect(sizeClues("ADULT XL (46-48) TG/XG")).toMatchObject({ letter: "XL", chest: "XL", intl: "XL" });
    expect(sizeClues("X-LARGE")).toMatchObject({ letter: "XL" });
  });
  it("ignores chest ranges on kids' tags", () => {
    expect(sizeClues("YOUTH L (14-16)").chest).toBeNull();
  });
  it("finds nothing in care text", () => {
    expect(sizeClues("100% PRESHRUNK COTTON MADE IN HONDURAS RN 15763")).toMatchObject({ letter: null, chest: null, intl: null });
  });
});

describe("checkTagSize", () => {
  it("fixes XL misread when the chest range and codes say 2XL (Sel's Slayer tee)", () => {
    const r = checkTagSize("XL", "HANES HEAVYWEIGHT ADULT XL (50-52)(2TG/2XG)");
    expect(r.size).toBe("2XL");
    expect(r.confirmed).toBe(true);
    expect(r.note).toMatch(/2XL.*first read as XL/);
  });
  it("fills an empty read from the clues", () => {
    expect(checkTagSize("", "ADULT 2XL (50-52)(2TG/2XG)").size).toBe("2XL");
    expect(checkTagSize("", "(50-52)").size).toBe("2XL");
  });
  it("keeps a read that the line confirms", () => {
    const r = checkTagSize("2XL", "ADULT 2XL (50-52)");
    expect(r).toMatchObject({ size: null, confirmed: true, conflict: false });
  });
  it("flags clues that disagree, never picks", () => {
    expect(checkTagSize("XL", "ADULT XL (50-52) TG/XG")).toMatchObject({ size: null, conflict: true });
  });
  it("a lone letter isn't confirmed", () => {
    expect(checkTagSize("L", "L")).toMatchObject({ size: null, confirmed: true });
    expect(checkTagSize("L", "")).toMatchObject({ size: null, confirmed: false, conflict: false });
  });
});

describe("tapeDisagrees", () => {
  it("one size off", () => {
    expect(tapeDisagrees("XL", 27.5)).toBe(true);
    expect(tapeDisagrees("XL", 25.25)).toBe(false);
    expect(tapeDisagrees("2XL", 25.25)).toBe(false);
    expect(tapeDisagrees("M", 23)).toBe(true);
    expect(tapeDisagrees("", 23)).toBe(false);
  });
  it("one size under is normal for vintage tees; two sizes under is not", () => {
    expect(tapeDisagrees("L", 21)).toBe(false);
    expect(tapeDisagrees("XL", 21)).toBe(true);
  });
});
