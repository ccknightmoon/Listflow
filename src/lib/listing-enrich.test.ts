import { describe, it, expect, vi, beforeEach } from "vitest";

const { ai, cat, defs } = vi.hoisted(() => ({ ai: vi.fn(), cat: vi.fn(), defs: vi.fn() }));
vi.mock("@/lib/openai-request", () => ({ openAIPost: (...a: unknown[]) => ai(...a) }));
vi.mock("@/lib/ebay-category", () => ({ chooseCategory: (...a: unknown[]) => cat(...a) }));
vi.mock("@/lib/ebay-aspects", () => ({ fetchAspectDefs: (...a: unknown[]) => defs(...a), defsForClient: (d: unknown) => d }));

import { passBAnswer } from "@/test/pass-b";
import { enrichListing, enrichVisionResult, chooseTitle, visionMeasurements, brandFirst } from "./listing-enrich";
import { parseAspectDefs } from "./item-specifics";

// A trimmed Men's Coats & Jackets aspect list.
const JACKET_DEFS = parseAspectDefs({
  aspects: [
    { localizedAspectName: "Brand", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" } },
    { localizedAspectName: "Size", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" } },
    { localizedAspectName: "Department", aspectConstraint: { aspectRequired: true, aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "Men" }, { localizedValue: "Women" }] },
    { localizedAspectName: "Type", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" }, aspectValues: [{ localizedValue: "Jacket" }, { localizedValue: "Coat" }] },
    { localizedAspectName: "Outer Shell Material", aspectConstraint: { aspectUsage: "RECOMMENDED", aspectMode: "FREE_TEXT", itemToAspectCardinality: "MULTI" }, aspectValues: [{ localizedValue: "Cotton Canvas" }] },
    { localizedAspectName: "Closure", aspectConstraint: { aspectUsage: "RECOMMENDED", aspectMode: "FREE_TEXT" }, aspectValues: [{ localizedValue: "Zip" }, { localizedValue: "Button" }] },
    { localizedAspectName: "Lining Material", aspectConstraint: { aspectUsage: "RECOMMENDED", aspectMode: "FREE_TEXT" } },
    { localizedAspectName: "Country/Region of Manufacture", aspectConstraint: { aspectUsage: "RECOMMENDED", aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "United States" }, { localizedValue: "Mexico" }] },
    { localizedAspectName: "Color", aspectConstraint: { aspectUsage: "RECOMMENDED", aspectMode: "FREE_TEXT", itemToAspectCardinality: "MULTI" }, aspectValues: [{ localizedValue: "Brown" }] },
  ],
});

const CARHARTT = {
  itemType: "Jacket", department: "Men", brand: "Carhartt", color: "Brown", size: "XL", condition: "Good - minor flaws",
  flaws: "fraying at both cuffs; small paint mark on back", vintage: "Yes", era: "90s", material: "Cotton Canvas",
  tagText: "Carhartt J97 BRN XL Made in USA 100% Cotton", measurements: { pitToPit: "26", length: "28 approx", sleeve: "" },
  specifics: { Closure: "Zip", "Lining Material": "Blanket", "Product Line": "Detroit Jacket", Model: "J97", "Country/Region of Manufacture": "United States" },
  suggestedTitle: "Vintage 90s Carhartt Detroit Jacket J97 Blanket Lined Duck Canvas Brown Mens XL Made in USA",
};

beforeEach(() => {
  ai.mockReset(); cat.mockReset(); defs.mockReset();
  cat.mockResolvedValue({ categoryId: "57988", categoryPath: "Clothing, Shoes & Accessories > Men > Men's Clothing > Coats, Jackets & Vests", needsReview: false, query: "q", rejected: [], kind: "outerwear" });
  defs.mockResolvedValue(JACKET_DEFS);
});

describe("enrichListing", () => {
  it("fills the category's aspects from photo facts, snaps values, and fits the title", async () => {
    ai.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ aspects: [] }) } }] });
    const r = await enrichListing("k", CARHARTT);
    expect(r.categoryId).toBe("57988");
    expect(r.itemSpecifics).toMatchObject({
      Brand: ["Carhartt"], Size: ["XL"], Department: ["Men"], Type: ["Jacket"], Color: ["Brown"],
      Closure: ["Zip"], "Lining Material": ["Blanket"], "Country/Region of Manufacture": ["United States"],
    });
    // Only this category's own aspects are kept (so every value is one eBay knows here).
    for (const k of ["Product Line", "Model", "Vintage"]) expect(r.itemSpecifics[k]).toBeUndefined();
    expect(r.missingRequired).toEqual([]);
    expect(r.suggestedTitle.length).toBeLessThanOrEqual(80);
    // Tape rules (Dec 2026): "28 approx" with no confidence counts as unsure → left blank and flagged.
    expect(r.measurementsList).toEqual([{ key: "pitToPit", inches: 26, approx: false }]);
    expect(r.issues.some((i) => /^Length: the tape was hard to read/.test(i))).toBe(true);
    // Everything required was already known from the photos, so only
    // recommended aspects that are still empty were sent to the text model.
    const prompt = JSON.stringify(ai.mock.calls[0]?.[1] ?? {});
    expect(prompt).toContain("Outer Shell Material");
    expect(prompt).not.toContain('\\"name\\":\\"Brand\\"');
  });

  it("uses the text model's answer only for aspects the photos didn't fill, and never lets it override them", async () => {
    ai.mockImplementation(async (_k: string, body: unknown) => passBAnswer(body, { "Outer Shell Material": "cotton canvas", Brand: "Dickies" }));
    const r = await enrichListing("k", CARHARTT);
    expect(r.itemSpecifics["Outer Shell Material"]).toEqual(["Cotton Canvas"]);
    expect(r.itemSpecifics.Brand).toEqual(["Carhartt"]);
  });

  it("no tag: Brand becomes Unbranded and Size comes from the tape, both said on the card (never a dead end)", async () => {
    ai.mockResolvedValue({ choices: [{ message: { content: "{}" } }] });
    const r = await enrichListing("k", { ...CARHARTT, size: "", brand: "", tagText: "" });
    expect(r.missingRequired).toEqual([]);
    expect(r.itemSpecifics.Brand).toEqual(["Unbranded"]);
    expect(r.itemSpecifics.Size).toEqual(["XL"]);
    expect(r.issues.some((i) => /No brand tag/.test(i))).toBe(true);
    expect(r.issues.some((i) => /No size tag seen, so Size XL/.test(i))).toBe(true);
  });

  it("no tag and no measurements: Size stays for the seller to pick (with a note), Brand still Unbranded", async () => {
    ai.mockResolvedValue({ choices: [{ message: { content: "{}" } }] });
    const r = await enrichListing("k", { ...CARHARTT, size: "", brand: "", tagText: "", measurements: {} });
    expect(r.missingRequired).toEqual(["Size"]);
    expect(r.itemSpecifics.Brand).toEqual(["Unbranded"]);
    expect(r.issues.some((i) => /pick the size on the card/.test(i))).toBe(true);
  });

  it("a Youth tag never lists as an adult size (Sel's SpongeBob tees, Dec 31)", async () => {
    ai.mockImplementation(async (_k: string, body: unknown) => passBAnswer(body, {}));
    const TEE_DEFS = parseAspectDefs({ aspects: [
      { localizedAspectName: "Brand", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" } },
      { localizedAspectName: "Size", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" }, aspectValues: ["S", "M", "L"].map((localizedValue) => ({ localizedValue })) },
      { localizedAspectName: "Department", aspectConstraint: { aspectRequired: true, aspectMode: "SELECTION_ONLY" }, aspectValues: ["Boys", "Girls", "Unisex Kids"].map((localizedValue) => ({ localizedValue })) },
    ] });
    defs.mockResolvedValue(TEE_DEFS);
    const r = await enrichListing("k", {
      itemType: "T-Shirt", department: "", brand: "GILDAN", color: "White", size: "L", condition: "Good", subject: "SpongeBob SquarePants", material: "Cotton", measurements: { pitToPit: "18" }, specifics: {},
      suggestedTitle: "SpongeBob SquarePants Cartoon Graphic Crewneck Cotton Blend T-Shirt Large White",
      tagText: "GILDAN ACTIVEWEAR / ULTRA BLEND / HEAVYWEIGHT / Youth L / 50% COTTON / 50% POLYESTER / MADE IN HONDURAS",
      tag: { brand: "GILDAN", size: "L", sizeLine: "Youth L" },
    });
    expect(r.suggestedTitle).toMatch(/SpongeBob.*Youth (Size L|Large)/);
    expect(String(r.suggestedTitle).length).toBeLessThanOrEqual(80);
    expect(r.itemSpecifics.Size).toEqual(["L"]);
    expect(r.itemSpecifics.Department?.[0]).not.toMatch(/^(Men|Women|Teens|Unisex Adult)$/);
    expect(cat.mock.calls[0][0]).toMatchObject({ department: expect.stringMatching(/kid|boy/i) });
  });

  it("survives a failing text model", async () => {
    ai.mockRejectedValue(new Error("rate limited"));
    const r = await enrichListing("k", CARHARTT);
    expect(r.itemSpecifics.Brand).toEqual(["Carhartt"]);
  });
});

describe("enrichVisionResult", () => {
  it("without an eBay connection returns the vision fields with flattened measurements", async () => {
    const r = await enrichVisionResult("k", CARHARTT, null);
    expect(r.pitToPit).toBe("26");
    expect(r.measurementLines).toEqual(['Pit to pit: 26"']); // the unsure "28 approx" is left blank
    expect(r.measurementFlags?.map((f) => f.key)).toEqual(["length"]);
    expect(r.itemSpecifics).toBeUndefined();
  });
  it("falls back cleanly when enrichment throws", async () => {
    const r = await enrichVisionResult("k", CARHARTT, async () => { throw new Error("eBay down"); });
    expect(r.brand).toBe("Carhartt");
    expect((r.suggestedTitle ?? "").length).toBeLessThanOrEqual(80);
  });
});

describe("helpers", () => {
  it("reads old top-level and new nested measurements", () => {
    expect(visionMeasurements({ pitToPit: "20", waist: "approx 32" })).toEqual([{ key: "pitToPit", inches: 20, approx: false }, { key: "waist", inches: 32, approx: true }]);
  });
  it("moves the brand to the front of the AI's title", () => {
    expect(brandFirst("Vintage 90s Carhartt Detroit Jacket J97 Men's XL Brown", "Carhartt")).toBe("Vintage 90s Carhartt Detroit Jacket J97 Men's XL Brown");
    expect(brandFirst("Carhartt Jacket", "Carhartt")).toBe("Carhartt Jacket");
    expect(brandFirst("Vintage Jacket", "Unbranded")).toBe("Vintage Jacket");
  });
  it("composes a title when the AI's is missing or too short", () => {
    const t = chooseTitle({ suggestedTitle: "Jersey", itemType: "Jersey" }, { Brand: ["Mitchell & Ness"], Department: ["Men"], Team: ["Dallas Cowboys"], Player: ["Michael Irvin"], Size: ["52"], Color: ["Blue"], Vintage: ["Yes"] });
    expect(t).toBe("Vintage Mitchell & Ness Men's Jersey Dallas Cowboys Michael Irvin Size 52 Blue");
  });
});

import { fiberToMaterial, tagEvidence } from "./listing-enrich";
describe("Pass A evidence (tag OCR) wins", () => {
  it("fiber content → material, largest first", () => {
    expect(fiberToMaterial("100% Polyester")).toBe("Polyester");
    expect(fiberToMaterial("50% Cotton 50% Polyester")).toBe("Cotton/Polyester");
    expect(fiberToMaterial("60% cotton, 40% polyester")).toBe("Cotton/Polyester");
    expect(fiberToMaterial("Cotton blend")).toBe("Cotton blend");
  });
  it("tag brand/size/fiber/country override what the model guessed from the look", async () => {
    const r = await enrichListing("k", {
      ...CARHARTT, brand: "Dickies", size: "L",
      tag: { brand: "Carhartt", size: "XL", fiber: "100% Cotton", madeIn: "USA" },
    });
    expect(r.itemSpecifics.Brand).toEqual(["Carhartt"]);
    expect(r.itemSpecifics.Size).toEqual(["XL"]);
    expect(r.itemSpecifics["Country/Region of Manufacture"]).toEqual(["United States"]);
    expect(r.evidence).toMatchObject({ brandFromTag: true, sizeFromTag: true, countryFromTag: true });
    expect(tagEvidence({ tag: {} }).brandFromTag).toBe(false);
  });
  it("tagged, complete items are Ready with a title that agrees with the specifics", async () => {
    ai.mockImplementation(async (_k: string, body: unknown) => (await import("@/test/pass-b")).passBAnswer(body, {}));
    const r = await enrichListing("k", { ...CARHARTT, tag: { brand: "Carhartt", size: "XL" } });
    expect(r.confidence.status).toBe("ready");
    expect(r.suggestedTitle).toMatch(/^Vintage 90s Carhartt/);
    expect(r.suggestedTitle).toMatch(/Size XL/);
    expect(r.suggestedTitle.length).toBeLessThanOrEqual(80);
  });
  it("no tag evidence for brand and size → Needs a look, naming those fields", async () => {
    ai.mockImplementation(async (_k: string, body: unknown) => (await import("@/test/pass-b")).passBAnswer(body, {}));
    const r = await enrichListing("k", { ...CARHARTT, tag: {} });
    expect(r.confidence.status).toBe("needs-look");
    expect(r.confidence.reasons.map((x) => x.field)).toEqual(expect.arrayContaining(["Brand", "Size"]));
  });
});
