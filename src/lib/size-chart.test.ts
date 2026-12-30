import { describe, expect, it } from "vitest";
import { learnTeeChart, pickFromChart, MODERN_TEE } from "./size-chart";
import { pitOf } from "./size-chart-server";
import { noTagFill } from "./no-tag";
import { assessConfidence } from "./confidence";
import type { AspectDef } from "./item-specifics";

// Sel's own listed tees (medians Dec 29, 2026): S 17.9, M 19.75, L 21, XL 23.5, 2XL 25.6.
const tee = (size: string, pit: number) => ({ size, pit, text: "T-Shirt Vintage Band Tee" });
const SEL = [
  ...[17.5, 17.9, 18.25].map((p) => tee("S", p)),
  ...[19, 19.75, 20.75, 19.5].map((p) => tee("M", p)),
  ...[20.8, 21, 21.5, 21].map((p) => tee("L", p)),
  ...[23, 23.5, 24, 23.25].map((p) => tee("XL", p)),
  ...[25, 25.6, 26.5].map((p) => tee("2XL", p)),
];

describe("learnTeeChart", () => {
  it("learns the seller's own middles", () => {
    const c = learnTeeChart(SEL)!;
    const mid = Object.fromEntries(c);
    expect(mid.M).toBeCloseTo(19.63, 1);
    expect(mid.L).toBe(21);
    expect(mid.XL).toBeCloseTo(23.38, 1);
    expect(mid["3XL"]).toBeGreaterThan(mid["2XL"]);
    expect(mid.XS).toBeLessThan(mid.S);
  });
  it("needs 3 sizes with 3 items each", () => {
    expect(learnTeeChart(SEL.filter((r) => r.size === "L" || r.size === "XL"))).toBeNull();
  });
  it("leaves out women's, kids', hoodies and non-tees", () => {
    const noise = [
      { size: "XL", pit: 18, text: "Women's T-Shirt" },
      { size: "XL", pit: 18, text: "Youth tee" },
      { size: "M", pit: 26, text: "Hoodie Sweatshirt" },
      { size: "M", pit: 26, text: "Jacket" },
    ];
    expect(learnTeeChart([...SEL, ...noise, ...noise, ...noise])).toEqual(learnTeeChart(SEL));
  });
  it("normalizes tag spellings (XXL, ADULT XL (46-48))", () => {
    const c = learnTeeChart([...SEL, tee("ADULT XL (46-48)", 23.5), tee("XXL", 25.5)]);
    expect(c).not.toBeNull();
  });
});

describe("pickFromChart: the Dec 27 corrections (all were one size too small)", () => {
  const c = learnTeeChart(SEL)!;
  it.each([
    [23, "XL"], // 1867: was M
    [24, "XL"], // 1868: was L
    [20.75, "L"], // 1873: was M
    [23.5, "XL"], // 1878: was L
  ])('%s" -> %s', (pit, size) => {
    expect(pickFromChart(pit, c)?.size).toBe(size);
  });
  it("1877 (22.5\", Sel chose L) is flagged as between two sizes", () => {
    const p = pickFromChart(22.5, c)!;
    expect([p.size, p.between].sort()).toEqual(["L", "XL"]);
  });
  it("tagged items Sel kept stay the same", () => {
    expect(pickFromChart(23.25, c)?.size).toBe("XL"); // 1880
    expect(pickFromChart(21, c)?.size).toBe("L"); // 1882
    expect(pickFromChart(17.5, c)?.size).toBe("S"); // 1885
    expect(pickFromChart(26.5, c)?.size).toBe("2XL"); // 1887
  });
  it("far outside the chart = nothing", () => {
    expect(pickFromChart(40, MODERN_TEE)).toBeNull();
    expect(pickFromChart(12, MODERN_TEE)).toBeNull();
  });
});

describe("pitOf", () => {
  it("saved measurement first, else the description line", () => {
    expect(pitOf({ item_specifics: { measurements: [{ key: "pitToPit", inches: 23 }] }, description: null })).toBe(23);
    expect(pitOf({ item_specifics: null, description: "<p>Pit to pit: 21.25\"</p>" })).toBe(21.25);
    expect(pitOf({ item_specifics: null, description: "nothing" })).toBeNull();
  });
});

describe("noTagFill with the seller's chart", () => {
  const defs: AspectDef[] = [{ name: "Size", required: true, mode: "SELECTION_ONLY", values: ["S", "M", "L", "XL", "2XL"], valuesTruncated: false } as AspectDef];
  const ctx = (pit: number, teeChart = learnTeeChart(SEL)) => ({
    brandFromTag: false, sizeFromTag: false, tagSeen: true, kind: "top", title: "Vintage Band T-Shirt", itemType: "T-Shirt",
    measurements: [{ key: "pitToPit" as const, inches: pit, approx: false }], teeChart,
  });
  it("uses the seller's sizes (23\" = XL, the modern chart said L/M)", () => {
    const r = noTagFill({}, defs, ctx(23));
    expect(r.aspects.Size).toEqual(["XL"]);
    expect(r.notes[0]).toMatch(/by your own sizes/);
  });
  it("without a chart keeps the modern chart", () => {
    expect(noTagFill({}, defs, ctx(23, null)).aspects.Size).toEqual(["L"]);
  });
  it("between two sizes shows on the card", () => {
    const r = noTagFill({}, defs, ctx(22.5));
    const between = r.notes.find((n) => n.startsWith("Between"));
    expect(between).toBeTruthy();
    const conf = assessConfidence({ issues: r.notes, sizeFromTag: false, brandFromTag: true, hasMeasurements: true });
    expect(conf.reasons.some((x) => x.field === "Size" && x.points === 15)).toBe(true);
  });
});
