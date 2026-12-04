import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { cardFor, finishedGroups, groupKey, nextShotHint, shotChecklist } from "./camera-session";
import { applyTemplateSpecifics, floorPercentFor, parseSpeedSettings, speedPatch, templateFor } from "./speed-settings";
import TemplatesEditor, { parseSpecificsLines, templateSummary } from "@/components/TemplatesEditor";

describe("camera mode (speed plan Phase 3)", () => {
  it("shot guide and checklist per item", () => {
    expect(nextShotHint(0)).toBe("Front");
    expect(nextShotHint(2)).toBe("Tag (brand + size)");
    expect(nextShotHint(9)).toBe("Anything else (optional)");
    expect(shotChecklist(2).map((c) => c.done)).toEqual([true, true, false, false, false]);
  });
  it("items finish while shooting (all but the open one); cards are never photos", () => {
    // card FIRST: 0 = card(next), 1-3 item A, 4 = card(next), 5-6 item B (still open)
    const cards = new Set([0, 4]);
    const owner = new Map<number, "prev" | "next">([[0, "next"], [4, "next"]]);
    expect(finishedGroups(cards, new Set(), 7)).toEqual([[1, 2, 3]]);
    const all = finishedGroups(cards, new Set(), 7, true);
    expect(all).toEqual([[1, 2, 3], [5, 6]]);
    expect(all.map((g) => cardFor(g, owner))).toEqual([0, 4]);
    // card LAST: 0-1 item A, 2 = card(prev), 3-4 item B, 5 = card(prev)
    const owner2 = new Map<number, "prev" | "next">([[2, "prev"], [5, "prev"]]);
    const g2 = finishedGroups(new Set([2, 5]), new Set([3]), 6, true);
    expect(g2).toEqual([[0, 1], [3, 4]]);
    expect(g2.map((g) => cardFor(g, owner2))).toEqual([2, 5]);
    // "Next item" taps only (no cards): starts split items, no SKU card.
    expect(finishedGroups(new Set(), new Set([0, 3]), 5)).toEqual([[0, 1, 2]]);
    expect(cardFor([0, 1, 2], new Map())).toBeNull();
    expect(groupKey([3, 1, 2])).toBe(groupKey([1, 2, 3]));
  });
  it("wired: camera shoots Blobs + SKU card button + wake lock; page analyses finished items while shooting", () => {
    const cam = readFileSync("src/components/BatchCamera.tsx", "utf8");
    expect(cam).toContain('aria-label="Shoot the SKU card"');
    expect(cam).toContain('canvas.toBlob(done, "image/jpeg", 0.82)');
    expect(cam).toContain('wakeLock?.request("screen")');
    expect(cam).toContain('playsInline');
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain("preAnalyzeFinished(idx + 1, photo);");
    expect(page).toContain("const early = preAnalyzed.current.get(groupKey(groups[i]));");
    expect(page).toContain("void readCardSku(idx, blob);");
  });
});

describe("templates per item type (speed plan P3-2)", () => {
  const s = parseSpeedSettings({ templates: { "T-Shirt": { floorPercent: 85, storeCategoryId: "123", storeCategoryName: "Tees", specifics: { Department: "Men", " ": "x" } }, junk: "x", jacket: { floorPercent: 10 } } });
  it("parse + validate; match by type or its last word", () => {
    expect(s.templates["t-shirt"]).toEqual({ floorPercent: 85, storeCategoryId: "123", storeCategoryName: "Tees", specifics: { Department: "Men" } });
    expect(s.templates.jacket).toEqual({ floorPercent: 50 });
    expect(templateFor(s, "Graphic T-Shirt")?.storeCategoryId).toBe("123");
    expect(floorPercentFor(s, "t-shirt")).toBe(85);
    expect(floorPercentFor(s, "polo")).toBe(80);
    expect(speedPatch({ templates: [] })).toHaveProperty("error");
  });
  it("fills only empty specifics; the AI's reading wins", () => {
    const t = templateFor(s, "t-shirt");
    expect(applyTemplateSpecifics({ itemSpecifics: { Department: ["Women"] } }, t).itemSpecifics).toEqual({ Department: ["Women"] });
    expect(applyTemplateSpecifics({ itemSpecifics: { Brand: ["Nike"] } }, t).itemSpecifics).toEqual({ Brand: ["Nike"], Department: ["Men"] });
    const same = { itemSpecifics: {} };
    expect(applyTemplateSpecifics(same, null)).toBe(same);
  });
  it("editor helpers + render; queue + page use the template", () => {
    expect(parseSpecificsLines("Department: Men\nbad line\nSleeve Length: Short Sleeve")).toEqual({ Department: "Men", "Sleeve Length": "Short Sleeve" });
    expect(templateSummary(s.templates["t-shirt"])).toBe("floor 85% · shelf Tees · Department: Men");
    const html = renderToStaticMarkup(createElement(TemplatesEditor, { templates: s.templates, onSave: () => {} }));
    expect(html).toContain("Templates by item type");
    expect(html).toContain("t-shirt");
    expect(readFileSync("src/lib/jobs/processors.ts", "utf8")).toContain("applyTemplateSpecifics(analysis, tpl)");
    expect(readFileSync("src/app/batch-upload/page.tsx", "utf8")).toContain("applyTemplateSpecifics(raw, templateFor(speed, raw.itemType))");
  });
});
