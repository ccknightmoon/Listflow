import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { attentionFields, autoListGate, countdown, AUTO_LIST_MIN_SCORE, type AutoListInput } from "./auto-list";
import { AUTO_LIST_DELAY_MS, SPEED_DEFAULTS } from "./speed-settings";
import { assessConfidence } from "./confidence";

const sure = assessConfidence({ brandFromTag: true, sizeFromTag: true, hasMeasurements: true, photoCount: 6 });
const base: AutoListInput = { confidence: sure, blockers: [], priceOk: true, priceSource: "own", ownCount: 3, duplicate: false, ebayCheck: "ok", hasSku: true, requireSku: true, listedOrListing: false, undone: false };

describe("auto-list gate (speed plan P1-7)", () => {
  it("everything agrees + eBay's check passed = ok", () => {
    expect(sure.score).toBeGreaterThanOrEqual(AUTO_LIST_MIN_SCORE);
    expect(autoListGate(base)).toEqual({ ok: true, needsEbayCheck: false, reasons: [] });
  });
  it("eBay's check is run first when everything else passes", () => {
    expect(autoListGate({ ...base, ebayCheck: undefined })).toMatchObject({ ok: false, needsEbayCheck: true });
    expect(autoListGate({ ...base, ebayCheck: "checking" })).toMatchObject({ ok: false, needsEbayCheck: false });
  });
  it("any doubt keeps it for Sel", () => {
    const cases: Array<[Partial<AutoListInput>, string]> = [
      [{ confidence: assessConfidence({ brandFromTag: false, sizeFromTag: true, hasMeasurements: true }) }, "Confidence"],
      [{ blockers: ["Set a price"] }, "Set a price"],
      [{ priceSource: "comps", comparableActiveCount: 2 }, "isn't backed"],
      [{ priceSource: "estimate" }, "isn't backed"],
      [{ priceWarning: "x" }, "Price flagged"],
      [{ duplicate: true }, "already have"],
      [{ hasSku: false }, "No SKU"],
      [{ ebayCheck: "error" }, "eBay's check failed"],
      [{ undone: true }, "Undo"],
      [{ listedOrListing: true }, "Already listed"],
    ];
    for (const [patch, why] of cases) {
      const g = autoListGate({ ...base, ...patch });
      expect(g.ok).toBe(false);
      expect(g.needsEbayCheck).toBe(false);
      expect(g.reasons.join(" | ")).toContain(why);
    }
    expect(autoListGate({ ...base, priceSource: "comps", comparableActiveCount: 5, requireSku: false, hasSku: false }).ok).toBe(true);
  });
  it("defaults: OFF, 10-minute Undo window", () => {
    expect(SPEED_DEFAULTS.autoListReady).toBe(false);
    expect(AUTO_LIST_DELAY_MS).toBe(600_000);
    expect(countdown(599_001)).toBe("10:00");
    expect(countdown(61_000)).toBe("1:01");
    expect(countdown(-5)).toBe("0:00");
  });
  it("attention list: blocking first, deduped", () => {
    const c = assessConfidence({ brandFromTag: false, sizeFromTag: false, missingRequired: ["Department"] });
    expect(attentionFields(c, ["Fix the offer floor: too high"], ["Price"])).toEqual(["Department", "Brand", "Size", "Price"]);
  });
  it("wired: needs Settings + AUTO_LIST_ENABLED, Undo, compact Ready rows, List all ready kept", () => {
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain("const autoListOn = speed.autoListReady && autoListLive && !speed.automationsPaused;");
    expect(page).toContain("onClick={() => undoAutoList(i)}");
    expect(page).toContain('data-ready-compact="true"');
    expect(page).toContain("List all Ready (");
    expect(readFileSync("src/app/api/settings/speed/route.ts", "utf8")).toContain('autoListLive: process.env.AUTO_LIST_ENABLED === "1"');
  });
});
