import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readTapeMeasurements, measurementFlagIssues, MIN_CONFIDENCE } from "./tape-measurements";
import { measurementKeysFor } from "./garment";
import { enrichVisionResult } from "./listing-enrich";
import { listingDescriptionHtml } from "./item-specifics";
import { finalizeListingDescription, SEE_PHOTOS_MEASUREMENTS } from "./store-intro";

const fx = (name: string) => JSON.parse(readFileSync(`src/lib/__fixtures__/tape/${name}.json`, "utf8")) as Record<string, unknown>;
const TOP = measurementKeysFor("top");
const BOTTOM = measurementKeysFor("bottom");
const pick = (ms: Array<{ key: string; inches: number }>) => Object.fromEntries(ms.map((m) => [m.key, m.inches]));

describe("tape-measure photos → measurement fields", () => {
  it("clear tape on a tee: pit to pit + length filled with their confidence", () => {
    const r = readTapeMeasurements(fx("tee-clear"), TOP);
    expect(r.tapeDetected).toBe(true);
    expect(r.tapePhotos).toEqual([3, 4]);
    expect(pick(r.measurements)).toEqual({ pitToPit: 21.5, length: 28 });
    expect(r.confidence).toEqual({ pitToPit: 0.93, length: 0.88 });
    expect(r.overall).toBe(0.88);
    expect(r.flags).toEqual([]);
  });
  it("jeans: full waist, inseam, rise filled; a low-confidence leg opening is left blank and flagged", () => {
    const r = readTapeMeasurements(fx("jeans-flat-doubled"), BOTTOM);
    expect(pick(r.measurements)).toEqual({ waist: 34, inseam: 30.5, rise: 10.25 });
    expect(r.measurements.find((m) => m.key === "rise")!.approx).toBe(true); // 0.7 → filled but marked approx
    expect(r.flags.map((f) => f.key)).toEqual(["legOpening"]);
    expect(measurementFlagIssues(r)[0]).toMatch(/Leg opening: the tape was hard to read \(55% sure\) — left blank/);
  });
  it("a flat waist that wasn't doubled is never filled", () => {
    const r = readTapeMeasurements(fx("jeans-half-waist"), BOTTOM);
    expect(pick(r.measurements)).toEqual({ inseam: 32 });
    expect(r.flags[0]).toMatchObject({ key: "waist", read: 16 });
    expect(r.flags[0].reason).toMatch(/half the waist/);
  });
  it("blurry tape: 'approx' lowers confidence; under the threshold = blank", () => {
    const r = readTapeMeasurements(fx("hoodie-blurry"), TOP);
    expect(MIN_CONFIDENCE).toBe(0.6);
    // 0.7 - 0.15 (approx) = 0.55 → blank; length 0.4 → blank
    expect(r.measurements).toEqual([]);
    expect(r.flags.map((f) => [f.key, f.confidence])).toEqual([["pitToPit", 0.55], ["length", 0.4]]);
  });
  it("no tape photo: numbers are guesses → blank + flagged", () => {
    const r = readTapeMeasurements(fx("tee-no-tape"), TOP);
    expect(r.tapeDetected).toBe(false);
    expect(r.measurements).toEqual([]);
    expect(r.flags.every((f) => /no tape-measure photo/.test(f.reason))).toBe(true);
  });
  it("implausible numbers are refused", () => {
    const r = readTapeMeasurements(fx("tee-implausible"), TOP);
    expect(pick(r.measurements)).toEqual({ length: 28 });
    expect(r.flags[0].reason).toMatch(/Pit to pit: 52" isn't a normal/);
  });
  it("answers from before the confidence field still work (approx = unsure)", () => {
    const r = readTapeMeasurements(fx("tee-old-format"), TOP);
    expect(pick(r.measurements)).toEqual({ pitToPit: 22 });
    expect(r.flags.map((f) => f.key)).toEqual(["length"]);
  });
  it("no inseam on a top, no pit to pit on pants", () => {
    const r = readTapeMeasurements({ tapePhotos: [1], measurements: { pitToPit: "22", inseam: "30" }, measurementConfidence: { pitToPit: 0.9, inseam: 0.9 } }, TOP);
    expect(pick(r.measurements)).toEqual({ pitToPit: 22 });
  });
});

describe("in the AI result (no eBay connection path)", () => {
  it("fills measurementsList + old top-level fields with trusted values only, and reports flags", async () => {
    const r = await enrichVisionResult("k", { ...fx("jeans-flat-doubled"), suggestedTitle: "Levi's 505 Jeans 34x30" }, null);
    expect(pick(r.measurementsList ?? [])).toEqual({ waist: 34, inseam: 30.5, rise: 10.25 });
    expect(r.measurementFlags?.map((f) => f.key)).toEqual(["legOpening"]);
    expect(r.measurementConfidence).toMatchObject({ waist: 0.9 });
    expect(r.waist).toBe("34");
    expect(r.measurementLines).toContain('Waist: 34"');
    const blurry = await enrichVisionResult("k", fx("hoodie-blurry"), null);
    expect(blurry.pitToPit).toBe(""); // never shows the unsure number
  });
});

describe("works with 'Measurements: see photos'", () => {
  it("the fields stay filled; only the description text says 'See photos'", async () => {
    const r = await enrichVisionResult("k", fx("tee-clear"), null);
    const ms = r.measurementsList ?? [];
    expect(ms.length).toBe(2);
    const html = listingDescriptionHtml({ title: "Tee", description: "A tee.", condition: "Excellent used" }, {}, ms, null);
    expect(html).toMatch(/Pit to pit/);
    const seePhotos = finalizeListingDescription(html, { storeIntro: null, measurementsSeePhotos: true });
    expect(seePhotos).toContain(SEE_PHOTOS_MEASUREMENTS);
    expect(seePhotos).not.toMatch(/Pit to pit: 21/);
    const listed = finalizeListingDescription(html, { storeIntro: null, measurementsSeePhotos: false });
    expect(listed).toMatch(/21\.5/);
    // the internal fields are untouched by the setting
    expect(ms.map((m) => m.key)).toEqual(["pitToPit", "length"]);
  });
});
