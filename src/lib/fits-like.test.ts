import { describe, it, expect } from "vitest";
import { fitsLikeLine, sizeForChest, letterSize, waistSize, type FitsLikeInput } from "@/lib/fits-like";
import { formatMeasurements, type AiResult } from "@/lib/ai-result";

const tee = (over: Partial<FitsLikeInput> = {}): FitsLikeInput => ({
  itemType: "T-Shirt",
  suggestedTitle: "Vintage 80s Band T-Shirt",
  size: "L",
  department: "Men",
  evidence: { sizeFromTag: true },
  measurementsList: [{ key: "pitToPit", inches: 19, approx: false }],
  measurementConfidence: { pitToPit: 0.95 },
  ...over,
});

describe("fitsLikeLine", () => {
  it("adds a line when a tag L measures like an S", () => {
    expect(fitsLikeLine(tee())).toBe("Measures closer to a modern men's S. Please check the measurements above.");
  });
  it("stays quiet when the tag is only one size off", () => {
    expect(fitsLikeLine(tee({ size: "M" }))).toBeNull();
  });
  it("adds a line when no size was read from a tag", () => {
    expect(fitsLikeLine(tee({ size: "", evidence: { sizeFromTag: false }, measurementsList: [{ key: "pitToPit", inches: 23, approx: false }] }))).toContain("modern men's L");
  });
  it("never guesses between sizes", () => {
    expect(fitsLikeLine(tee({ measurementsList: [{ key: "pitToPit", inches: 20, approx: false }], size: "2XL" }))).toBeNull();
  });
  it("needs a confident, exact tape read", () => {
    expect(fitsLikeLine(tee({ measurementConfidence: { pitToPit: 0.7 } }))).toBeNull();
    expect(fitsLikeLine(tee({ measurementConfidence: {} }))).toBeNull();
    expect(fitsLikeLine(tee({ measurementsList: [{ key: "pitToPit", inches: 19, approx: true }] }))).toBeNull();
    expect(fitsLikeLine(tee({ measurementsList: [] }))).toBeNull();
  });
  it("only for men's", () => {
    expect(fitsLikeLine(tee({ department: "Women" }))).toBeNull();
    expect(fitsLikeLine(tee({ department: "" }))).toBeNull();
    expect(fitsLikeLine(tee({ department: "Unisex Adults" }))).toBeNull();
  });
  it("skips risky cuts and non-plain kinds", () => {
    expect(fitsLikeLine(tee({ suggestedTitle: "Vintage Cropped Tee" }))).toBeNull();
    expect(fitsLikeLine(tee({ fit: "Oversized" }))).toBeNull();
    expect(fitsLikeLine(tee({ itemType: "Jacket", suggestedTitle: "Vintage Jacket" }))).toBeNull();
    expect(fitsLikeLine(tee({ itemType: "Jersey", suggestedTitle: "NFL Jersey" }))).toBeNull();
  });
  it("skips odd tag sizes it can't compare", () => {
    expect(fitsLikeLine(tee({ size: "42" }))).toBeNull();
  });
  it("uses the fuller chart for hoodies", () => {
    expect(fitsLikeLine(tee({ itemType: "Hoodie", suggestedTitle: "Vintage Hoodie", size: "XL", measurementsList: [{ key: "pitToPit", inches: 22, approx: false }] }))).toContain("modern men's M");
  });
  it("jeans: 3+ inches from the tag waist", () => {
    const jeans = (size: string, inches: number) => tee({ itemType: "Jeans", suggestedTitle: "Vintage Levi's Jeans", size, measurementsList: [{ key: "waist", inches, approx: false }], measurementConfidence: { waist: 0.9 } });
    expect(fitsLikeLine(jeans("34x30", 31))).toBe('Measures closer to a modern 31" waist. Please check the measurements above.');
    expect(fitsLikeLine(jeans("W32", 31))).toBeNull();
    expect(fitsLikeLine(jeans("32", 30.5))).toBeNull();
  });
});

describe("helpers", () => {
  it("sizeForChest", () => {
    expect(sizeForChest(21.4, { M: 21 })).toBe("M");
    expect(sizeForChest(21.6, { M: 21 })).toBeNull();
  });
  it("letterSize", () => {
    expect(letterSize("Large")).toBe("L");
    expect(letterSize("XXL")).toBe("2XL");
    expect(letterSize("10")).toBeNull();
  });
  it("waistSize", () => {
    expect(waistSize("32x30")).toBe(32);
    expect(waistSize("W34 L32")).toBeNull();
    expect(waistSize("M")).toBeNull();
  });
});

describe("formatMeasurements", () => {
  it("appends the line only when sure", () => {
    const r = { ...tee(), measurementLines: ["Pit to pit 19\""], condition: "Pre-owned" } as unknown as AiResult;
    expect(formatMeasurements(r)).toBe("Measurements: Pit to pit 19\". Measures closer to a modern men's S. Please check the measurements above.");
    expect(formatMeasurements({ ...r, size: "M" } as AiResult)).toBe("Measurements: Pit to pit 19\".");
  });
});
