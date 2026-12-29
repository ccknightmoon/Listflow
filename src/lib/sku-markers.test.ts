import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { buildSkuGroups, inferCardPosition, isCleanSplit, learnedPosition, MISSING_MARKER_PHOTOS, recordCardPosition, skuSplitNotice, parseSkuCardMode } from "./sku-markers";
import { defaultCostFor, parseSpeedSettings, speedPatch, SPEED_DEFAULTS } from "./speed-settings";
import { SpeedSettingsView } from "@/components/SpeedSettings";

const m = (index: number, code: string) => ({ index, code });

describe("SKU card split (speed plan P1-1)", () => {
  it("card LAST: closes its item, SKU goes to the photos before it, card dropped", () => {
    // photos 0-2 item A, 3 = card 1001, 4-5 item B, 6 = card 1002
    const g = buildSkuGroups([m(3, "1001"), m(6, "1002")], 7, "last");
    expect(g.groups).toEqual([[0, 1, 2], [4, 5]]);
    expect(g.skuByGroupIndex).toEqual({ 0: "1001", 1: "1002" });
    expect(g.cardPhotos).toEqual([3, 6]);
    expect(isCleanSplit(g)).toBe(true);
  });
  it("card FIRST: opens its item, SKU goes to the photos after it", () => {
    const g = buildSkuGroups([m(0, "1001"), m(4, "1002")], 7, "first");
    expect(g.groups).toEqual([[1, 2, 3], [5, 6]]);
    expect(g.skuByGroupIndex).toEqual({ 0: "1001", 1: "1002" });
    expect(isCleanSplit(g)).toBe(true);
  });
  it("photos outside any card's item become an item with no SKU (not clean)", () => {
    const g = buildSkuGroups([m(2, "1001")], 5, "last");
    expect(g.groups).toEqual([[0, 1], [3, 4]]);
    expect(g.skuByGroupIndex).toEqual({ 0: "1001" });
    expect(isCleanSplit(g)).toBe(false);
  });
  it("too many photos in one item isn't started by itself (16 is fine now); repeated SKU isn't clean", () => {
    const total = MISSING_MARKER_PHOTOS + 3;
    const g = buildSkuGroups([m(total - 1, "7")], total, "last");
    expect(g.tooBig).toEqual([0]);
    expect(isCleanSplit(g)).toBe(false);
    expect(skuSplitNotice(g, { position: "last", reason: "structure" })).not.toContain("missing");
    expect(buildSkuGroups([m(16, "7")], 17, "last").tooBig).toEqual([]);
    expect(isCleanSplit(buildSkuGroups([m(2, "5"), m(5, "5")], 6, "last"))).toBe(false);
  });
  it("position: setting > structure > timing > learned habit > last", () => {
    expect(inferCardPosition([m(3, "1")], 7, { mode: "first" })).toEqual({ position: "first", reason: "setting" });
    expect(inferCardPosition([m(0, "1"), m(4, "2")], 7)).toEqual({ position: "first", reason: "structure" });
    expect(inferCardPosition([m(3, "1"), m(6, "2")], 7)).toEqual({ position: "last", reason: "structure" });
    // Ambiguous structure (photos both before the first and after the last card):
    // cards shot 1 s before the next photo and 20 s after the previous one -> they open items.
    const times = [0, 5_000, 10_000, 30_000, 31_000, 35_000, 55_000, 56_000, 60_000];
    expect(inferCardPosition([m(3, "1"), m(6, "2")], 9, { times })).toEqual({ position: "first", reason: "timing" });
    const after = [0, 5_000, 10_000, 11_000, 31_000, 35_000, 36_000, 56_000, 60_000];
    expect(inferCardPosition([m(3, "1"), m(6, "2")], 9, { times: after })).toEqual({ position: "last", reason: "timing" });
    expect(inferCardPosition([m(3, "1"), m(6, "2")], 9, { stats: { first: 4, last: 1 } })).toEqual({ position: "first", reason: "learned" });
    expect(inferCardPosition([m(3, "1"), m(6, "2")], 9)).toEqual({ position: "last", reason: "default" });
    expect(inferCardPosition([], 9)).toBeNull();
  });
  it("learns only from real evidence; needs 3 batches and 75%", () => {
    let s = recordCardPosition(null, { position: "first", reason: "structure" });
    s = recordCardPosition(s, { position: "first", reason: "timing" });
    s = recordCardPosition(s, { position: "last", reason: "default" }); // a guess: not counted
    expect(s).toEqual({ first: 2, last: 0 });
    expect(learnedPosition(s)).toBeNull();
    expect(learnedPosition({ first: 3, last: 1 })).toBe("first");
    expect(learnedPosition({ first: 2, last: 2 })).toBeNull();
  });
});

describe("speed settings (migration 054)", () => {
  it("defaults: SKU split ON (auto), auto-start on, floor 80%, auto-list OFF, no costs", () => {
    expect(parseSpeedSettings(null)).toEqual(SPEED_DEFAULTS);
    expect(SPEED_DEFAULTS).toMatchObject({ skuCardMode: "auto", autoStart: true, floorPercent: 80, autoListReady: false, defaultCosts: {} });
    expect(parseSkuCardMode("weird")).toBe("auto");
    expect(parseSpeedSettings({ autoListReady: "yes", floorPercent: 300 })).toMatchObject({ autoListReady: false, floorPercent: 95 });
  });
  it("PATCH validation; stats can't be written by the browser", () => {
    expect(speedPatch({ skuCardMode: "first", floorPercent: 75, autoListReady: true })).toEqual({ values: { skuCardMode: "first", floorPercent: 75, autoListReady: true } });
    expect(speedPatch({ skuCardStats: { first: 99 } })).toHaveProperty("error");
    expect(speedPatch({ floorPercent: 20 })).toHaveProperty("error");
    expect(speedPatch({ skuCardMode: "sideways" })).toHaveProperty("error");
    expect(speedPatch({ defaultCosts: { "T-Shirt": "3", "bad\u0000": 1, jacket: -1 } })).toEqual({ values: { defaultCosts: { "t-shirt": 3 } } });
  });
  it("default cost by item type (exact, then the last word); none = null", () => {
    const s = { defaultCosts: { "t-shirt": 3, jacket: 8 } };
    expect(defaultCostFor(s, "T-Shirt")).toBe(3);
    expect(defaultCostFor(s, "Graphic T-Shirt")).toBe(3);
    expect(defaultCostFor(s, "polo")).toBeNull();
    expect(defaultCostFor({ defaultCosts: {} }, "jacket")).toBeNull();
  });
  it("Settings card renders the four SKU choices and the switches", () => {
    const html = renderToStaticMarkup(createElement(SpeedSettingsView, { s: { ...SPEED_DEFAULTS, skuCardStats: { first: 3, last: 0 } }, onSave: () => {} }));
    for (const t of ["Automatic (recommended)", "It&#x27;s the first photo", "It&#x27;s the last photo", "Off", "Lot ideas", "Item costs", "Templates by item type", "Learned: your SKU photo is usually the first photo."]) expect(html).toContain(t);
    // Everything but the SKU photo and the lowest offer starts folded.
    expect(html).not.toContain("Default cost by item type");
  });
  it("Batch upload: split ON by default, auto-start, SKUs survive analysis, per-item pricing", () => {
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain('const skuCardsOn = speed.skuCardMode !== "off" || autoDetectDividers;');
    expect(page).toContain("handleGroupPhotos({ auto: true }).then((r) => (r?.clean ? handleAnalyzeBatch(r.groups) : undefined))");
    expect(page).toContain("setCustomSkus((prev) => ({ ...cardSkus, ...prev }))");
    expect(page).toContain("if (!result.error && !result.pending) finishItem(result, i);");
    expect(page).not.toContain("fetchPricingForAll(");
  });
});
