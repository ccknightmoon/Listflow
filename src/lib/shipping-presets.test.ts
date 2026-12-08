import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_PRESETS, PRESETS_DEFAULT, presetFor, fillFromPreset, presetsFromRow, parsePresetsBody, packageOverrideFor, declaredPackage, formatOz } from "./shipping-presets";
import { packageOverrideError, packageOverrideValue } from "./draft-row";
import { buildDraftPayload } from "./draft-payload";
import { buildTradingItemXml, PACKAGE_TYPE_TO_CODE } from "./trading-listing";
import { CALCULATED_PACKAGE_TYPES, LISTING_SHIPPING_MODE, buildPackageWeightAndSize } from "./shipping";
import { ShippingPresetsView } from "@/components/ShippingPresets";
import type { AiResult } from "./ai-result";

const oz = (key: string) => DEFAULT_PRESETS.find((p) => p.key === key)!.weightOz;

describe("defaults (Sel's numbers), ON", () => {
  it("tee 8 oz, polo 10 oz, hoodie/sweatshirt 1 lb 8 oz, jeans 1 lb 8 oz, jacket 2 lb 8 oz", () => {
    expect(PRESETS_DEFAULT.enabled).toBe(true);
    expect([oz("tee"), oz("polo"), oz("hoodie"), oz("jeans"), oz("jacket")]).toEqual([8, 10, 24, 24, 40]);
    expect(formatOz(24)).toBe("1 lb 8 oz");
    expect(formatOz(40)).toBe("2 lb 8 oz");
    expect(formatOz(8)).toBe("8 oz");
  });
  it("only package types Listflow already sends (calculated policies accept them; Trading codes exist)", () => {
    for (const p of DEFAULT_PRESETS) {
      expect(CALCULATED_PACKAGE_TYPES).toContain(p.packageType);
      expect(PACKAGE_TYPE_TO_CODE[p.packageType]).toBeTruthy();
    }
    expect(LISTING_SHIPPING_MODE).toBe("calculated");
  });
  it("missing/junk settings = defaults ON; saved values override per preset", () => {
    expect(presetsFromRow(null)).toEqual(PRESETS_DEFAULT);
    expect(presetsFromRow("x")).toEqual(PRESETS_DEFAULT);
    const s = presetsFromRow({ enabled: true, presets: [{ key: "tee", weightOz: 6, packageType: "PACKAGE_THICK_ENVELOPE", lengthIn: 10, widthIn: 8, heightIn: 1 }, { key: "tee", weightOz: -1 }] });
    expect(s.presets.find((p) => p.key === "tee")!.weightOz).toBe(6);
    expect(presetsFromRow({ enabled: false }).enabled).toBe(false);
  });
  it("settings body is validated", () => {
    expect(parsePresetsBody({ presets: [{ key: "nope" }] })).toEqual({ error: 'Unknown preset "nope".' });
    expect(parsePresetsBody({ presets: [{ key: "tee", weightOz: 0, packageType: "MAILING_BOX", lengthIn: 1, widthIn: 1, heightIn: 1 }] })).toHaveProperty("error");
    expect(parsePresetsBody({ enabled: "yes" })).toHaveProperty("error");
    expect(parsePresetsBody({ enabled: false, presets: [] })).toEqual({ value: { enabled: false, presets: [] } });
  });
});

describe("picking a preset from the detected type", () => {
  const p = (t: string, title = "") => presetFor(t, title, PRESETS_DEFAULT)?.key ?? null;
  it("by item type, then title; specific beats generic", () => {
    expect(p("T-Shirt")).toBe("tee");
    expect(p("Polo Shirt")).toBe("polo");
    expect(p("Hooded Sweatshirt")).toBe("hoodie");
    expect(p("Sweatshirt")).toBe("hoodie");
    expect(p("Jeans")).toBe("jeans");
    expect(p("Denim Jacket")).toBe("jacket");
    expect(p("Parka")).toBe("coat");
    expect(p("Sweatpants")).toBe("pants");
    expect(p("Button-Up Shirt")).toBe("buttonup");
    expect(p("Bottoms", "Levi's 501 Jeans 32x30")).toBe("jeans");
    expect(p("Cape")).toBeNull();
    expect(presetFor("T-Shirt", "", { ...PRESETS_DEFAULT, enabled: false })).toBeNull();
  });
});

describe("only fills empty fields; typed values always win", () => {
  const tee = presetFor("T-Shirt", "", PRESETS_DEFAULT);
  it("empty → preset", () => {
    expect(fillFromPreset(null, tee)).toEqual({ fields: { weightOz: 8, packageType: "PACKAGE_THICK_ENVELOPE", lengthIn: 12, widthIn: 9, heightIn: 1 }, filled: ["weightOz", "packageType", "lengthIn", "widthIn", "heightIn"] });
  });
  it("typed weight kept, rest filled", () => {
    const r = fillFromPreset({ weightOz: 13 }, tee);
    expect(r.fields.weightOz).toBe(13);
    expect(r.filled).not.toContain("weightOz");
  });
  it("draft payload: AI result gets the preset; a typed package isn't touched", () => {
    const base = { itemType: "Hoodie", suggestedTitle: "Nike Hoodie", condition: "Excellent used", flaws: "", brand: "Nike", color: "Black", size: "L" } as unknown as AiResult;
    expect(buildDraftPayload(base, null, []).packageOverride).toMatchObject({ weightOz: 24, packageType: "PARCEL_OR_PADDED_ENVELOPE" });
    expect(buildDraftPayload({ ...base, packageOverride: { weightOz: 30, packageType: "MAILING_BOX", lengthIn: 14, widthIn: 10, heightIn: 4 } }, null, []).packageOverride).toEqual({ weightOz: 30, packageType: "MAILING_BOX", lengthIn: 14, widthIn: 10, heightIn: 4 });
    expect(buildDraftPayload({ ...base, itemType: "Thing", suggestedTitle: "Thing" } as AiResult, null, []).packageOverride).toBeNull(); // no preset → estimate
    expect(packageOverrideFor({ itemType: "Hoodie" }, { ...PRESETS_DEFAULT, enabled: false })).toBeNull();
  });
});

describe("what eBay gets", () => {
  const estimate = { weightOz: 12, packageType: "PACKAGE_THICK_ENVELOPE", lengthIn: 12, widthIn: 9, heightIn: 1 };
  it("no package of its own = the old estimate, unchanged", () => {
    expect(declaredPackage(null, estimate)).toBe(estimate);
    const est = buildPackageWeightAndSize("T-Shirt", "M", null);
    expect(est.weight.value).toBeGreaterThan(0);
  });
  it("full package → sent as is; weight only → estimated box with that weight", () => {
    expect(declaredPackage({ weightOz: 24, packageType: "PARCEL_OR_PADDED_ENVELOPE", lengthIn: 14, widthIn: 10, heightIn: 3 }, estimate)).toEqual({ weightOz: 24, packageType: "PARCEL_OR_PADDED_ENVELOPE", lengthIn: 14, widthIn: 10, heightIn: 3 });
    expect(declaredPackage({ weightOz: 9.2 }, estimate)).toEqual({ ...estimate, weightOz: 10 });
  });
  it("Trading XML: 1 lb 8 oz in a padded envelope", () => {
    const xml = buildTradingItemXml({ title: "t", descriptionHtml: "", package: { weightOz: 24, lengthIn: 14, widthIn: 10, heightIn: 3, packageType: "PARCEL_OR_PADDED_ENVELOPE" } });
    expect(xml).toContain("<ShippingPackage>ParcelOrPaddedEnvelope</ShippingPackage><WeightMajor>1</WeightMajor><WeightMinor>8</WeightMinor>");
  });
  it("server validation of the per-item package", () => {
    expect(packageOverrideError(null)).toBeNull();
    expect(packageOverrideError({ weightOz: 8, packageType: "MAILING_BOX" })).toBeNull();
    expect(packageOverrideError({ weightOz: 0 })).toMatch(/weight/);
    expect(packageOverrideError({ packageType: "CRATE" })).toMatch(/package type/);
    expect(packageOverrideError("x")).toMatch(/object/);
    expect(packageOverrideValue({ weightOz: 8, junk: 1 })).toEqual({ weightOz: 8 });
    expect(packageOverrideValue({})).toBeNull();
  });
});

describe("Settings card", () => {
  it("renders every preset with weight + package, ON", () => {
    const html = renderToStaticMarkup(createElement(ShippingPresetsView, { initial: PRESETS_DEFAULT, available: true, onSave: async () => null }));
    for (const p of DEFAULT_PRESETS) expect(html).toContain(`data-testid="preset-${p.key}"`);
    expect(html).toContain("On — new items get the weight and package for their type");
  });
  it("without the migration it says so and stays on defaults", () => {
    const html = renderToStaticMarkup(createElement(ShippingPresetsView, { initial: PRESETS_DEFAULT, available: false, onSave: async () => null }));
    expect(html).toContain("Not available yet");
  });
});
