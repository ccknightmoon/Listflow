import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { attentionFields, autoListGate, countdown, readyCheck, withReadyCheck, AUTO_LIST_MIN_SCORE, type AutoListInput, type ReadyInput } from "./auto-list";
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
    expect(attentionFields(c, ["Fix the lowest offer: too high"], ["Price"])).toEqual(["Department", "Brand", "Size", "Price"]);
  });
  it("wired: needs Settings + AUTO_LIST_ENABLED, Undo, compact Ready rows, List all ready kept", () => {
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain("const autoListOn = speed.autoListReady && autoListLive && !speed.automationsPaused;");
    expect(page).toContain("onClick={() => undoAutoList(i)}");
    expect(page).toContain('data-ready-compact="true"');
    expect(page).toContain("ready now");
    expect(readFileSync("src/app/api/settings/speed/route.ts", "utf8")).toContain('autoListLive: process.env.AUTO_LIST_ENABLED === "1"');
  });
});

describe("Ready means ready (Dec 23)", () => {
  const ok: ReadyInput = { confidence: sure, blockers: [], priceOk: true, priceSource: "own", ownCount: 3, sellerPriced: false, duplicate: false, hasSku: true, requireSku: true };
  it("nothing left to do = Ready", () => {
    expect(readyCheck(ok)).toEqual({ ready: true, reasons: [] });
    expect(withReadyCheck(sure, readyCheck(ok))).toBe(sure);
  });
  it("names the one thing to check", () => {
    const cases: Array<[Partial<ReadyInput>, string]> = [
      [{ hasSku: false }, "No SKU"],
      [{ priceSource: "estimate" }, "Price"],
      [{ priceSource: "kind" }, "Price"],
      [{ priceWarning: "Too low?" }, "Price"],
      [{ weightOff: "5 lb is heavy for a tee" }, "Weight"],
      [{ duplicate: true }, "Duplicate"],
      [{ blockers: ["Set a price"], priceOk: false }, "Price"],
    ];
    for (const [patch, field] of cases) {
      const c = readyCheck({ ...ok, ...patch });
      expect(c.ready).toBe(false);
      expect(c.reasons.map((r) => r.field)).toEqual([field]);
      expect(withReadyCheck(sure, c)).toMatchObject({ ready: false, status: "needs-look" });
    }
  });
  it("the usual price for the kind counts once eBay's prices were looked at, but never for auto-list (Dec 31)", () => {
    const kind = { priceSource: "kind" as const, comparableActiveCount: 3 };
    expect(readyCheck({ ...ok, ...kind }).ready).toBe(true);
    expect(readyCheck({ ...ok, ...kind, comparableActiveCount: 2 }).ready).toBe(false);
    expect(readyCheck({ ...ok, ...kind, priceWarning: "far over" }).ready).toBe(false);
    expect(autoListGate({ confidence: sure, blockers: [], priceOk: true, ...kind, duplicate: false, ebayCheck: "ok", hasSku: true, requireSku: true, listedOrListing: false, undone: false }).ok).toBe(false);
  });
  it("a price the seller typed or confirmed is not a guess", () => {
    expect(readyCheck({ ...ok, priceSource: "estimate", priceWarning: "Too low?", sellerPriced: true }).ready).toBe(true);
  });
  it("sellers who don't use SKU cards don't need a SKU", () => {
    expect(readyCheck({ ...ok, hasSku: false, requireSku: false }).ready).toBe(true);
  });
  it("a low score with nothing blocking still says why", () => {
    const low = assessConfidence({ photoCount: 1 });
    const c = readyCheck({ ...ok, confidence: low });
    expect(c.ready).toBe(false);
    expect(c.reasons.length).toBeGreaterThan(0);
  });
});
