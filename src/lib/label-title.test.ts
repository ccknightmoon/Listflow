// Dec 2026 (Sel): a vintage M-65 field jacket got "Jacket Size Small 36-38
// Olive Green" -- the label (photo 5 of 10) was never read at full detail,
// and the title builder used only Type/Size/Color. These lock in the fix.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { ai, cat, defs } = vi.hoisted(() => ({ ai: vi.fn(), cat: vi.fn(), defs: vi.fn() }));
vi.mock("@/lib/openai-request", () => ({ openAIPost: (...a: unknown[]) => ai(...a) }));
vi.mock("@/lib/ebay-category", () => ({ chooseCategory: (...a: unknown[]) => cat(...a) }));
vi.mock("@/lib/ebay-aspects", () => ({ fetchAspectDefs: (...a: unknown[]) => defs(...a), defsForClient: (d: unknown) => d }));

import { enrichListing, contractYear, eraFromYear, vintageEvidence } from "./listing-enrich";
import { seoTitle, deCaps, newKeywords, titleIssues } from "./seo-title";
import { parseAspectDefs } from "./item-specifics";
import { planDetail, TAG_FINDER_PROMPT } from "./photo-plan";
import { tagFinderOn } from "./analyze-core";
import { ITEM_VISION_PROMPT } from "./vision-prompt";

const DEFS = parseAspectDefs({
  aspects: [
    { localizedAspectName: "Brand", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" } },
    { localizedAspectName: "Size", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" } },
    { localizedAspectName: "Department", aspectConstraint: { aspectRequired: true, aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "Men" }, { localizedValue: "Women" }] },
    { localizedAspectName: "Type", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" }, aspectValues: [{ localizedValue: "Jacket" }, { localizedValue: "Coat" }] },
    { localizedAspectName: "Color", aspectConstraint: { aspectUsage: "RECOMMENDED", aspectMode: "FREE_TEXT" } },
  ],
});

// What the vision step now returns once the label is read at full detail.
const M65 = {
  itemType: "Jacket", department: "Men", brand: "US Military", color: "Olive Green", size: "Medium Regular",
  condition: "Good - minor flaws", vintage: "Yes", era: "",
  tagText: "MEDIUM REGULAR Height: From 67 to 71 Chest: From 37 to 41 Stock No. 8415-00-782-2937 COAT, COLD WEATHER, MAN'S FIELD DSA 100-74-C-1234 SOUTHERN FIELD MANUFACTURING CO. INC",
  tag: { brand: "", size: "Medium Regular", contract: "DSA 100-74-C-1234", nomenclature: "Coat, Cold Weather, Man's Field", maker: "Southern Field Manufacturing Co. Inc" },
  model: "M-65 Field Jacket",
  keywords: ["Army", "Cold Weather", "Field Coat", "OG-107", "Military Surplus", "Vietnam Era"],
  specifics: {},
  suggestedTitle: "Jacket",
};

beforeEach(() => {
  ai.mockReset(); cat.mockReset(); defs.mockReset();
  ai.mockResolvedValue({ choices: [{ message: { content: "{}" } }] });
  cat.mockResolvedValue({ categoryId: "57988", categoryPath: "Men > Coats, Jackets & Vests", needsReview: false, query: "q", rejected: [], kind: "outerwear" });
  defs.mockResolvedValue(DEFS);
});

describe("titles from labels", () => {
  it("M-65 field jacket: brand, era from the contract, model, keywords, label size — near 80 chars", async () => {
    const r = await enrichListing("k", M65);
    const t = r.suggestedTitle;
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t.length).toBeGreaterThanOrEqual(65);
    expect(t.startsWith("US Military Vintage 70s M-65 Field Jacket")).toBe(true);
    expect(t).toContain("Medium Regular");
    expect(t).toContain("Army");
    expect(t).not.toMatch(/Small/);
    expect(r.itemSpecifics.Brand).toEqual(["US Military"]);
    expect(r.itemSpecifics.Size).toEqual(["Medium Regular"]);
    expect(titleIssues(t, r.itemSpecifics)).toEqual([]);
  });

  it("contract numbers give the year; 20+ years old counts as vintage evidence", () => {
    const now = new Date("2026-12-05");
    expect(contractYear({ tag: { contract: "DSA 100-74-C-1234" } }, now)).toBe(1974);
    expect(contractYear({ tagText: "DLA100-86-C-0408" }, now)).toBe(1986);
    expect(contractYear({ tagText: "SPO100-03-D-4012" }, now)).toBe(2003);
    expect(contractYear({ tagText: "RN 54156" }, now)).toBeNull();
    expect(eraFromYear(1974)).toBe("70s");
    expect(eraFromYear(2002)).toBe("Y2K");
    expect(eraFromYear(2015)).toBeNull();
    expect(vintageEvidence({ tagText: "DSA 100-74-C-1234" }, now)).toBe(true);
    expect(vintageEvidence({ tagText: "SPO100-12-D-4012" }, now)).toBe(false);
  });

  it("keywords fill the space without repeats or spam; model codes keep their caps", () => {
    expect(newKeywords("Carhartt Detroit Jacket Size XL Brown", ["Jacket", "Detroit", "Blanket Lined", "RARE", "Workwear", "Brown Duck"])).toEqual(["Blanket Lined", "Workwear", "Brown Duck"]);
    expect(deCaps("OG-107 M-65 MA-1 CARHARTT")).toBe("OG-107 M-65 MA-1 Carhartt");
    const t = seoTitle({ Brand: ["Levi's"], Type: ["Jeans"], Size: ["32x30"], Color: ["Blue"] }, { model: "501", keywords: ["Straight Leg", "Button Fly", "Denim"] });
    expect(t).toBe("Levi's 501 Jeans Straight Leg Button Fly Denim Size 32x30 Blue");
  });

  it("labels in the middle photos get read: tag finder on by default and told to look everywhere", () => {
    expect(tagFinderOn({})).toBe(true);
    expect(TAG_FINDER_PROMPT).toMatch(/any\s+photo/);
    expect(TAG_FINDER_PROMPT).toMatch(/spec label/);
    expect(planDetail(10, { front: 0, tags: [4] })[4]).toBe("high");
    for (const k of ['"model"', '"keywords"', '"contract"', "MEDIUM REGULAR", "DSA 100-74 = 1974"]) expect(ITEM_VISION_PROMPT).toContain(k);
  });
});
