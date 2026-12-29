import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { cardFor, cardRoleFor, finishedGroups, groupKey, nextShotHint, sessionCardMode, shotChecklist } from "./camera-session";
import { applyTemplateSpecifics, floorPercentFor, parseSpeedSettings, speedPatch, templateFor } from "./speed-settings";
import TemplatesEditor, { parseSpecificsLines, templateSummary } from "@/components/TemplatesEditor";

describe("camera mode (speed plan Phase 3)", () => {
  it("shot guide and checklist per item", () => {
    expect(nextShotHint(0)).toBe("Front");
    expect(nextShotHint(2)).toBe("Tag, if it has one. No tag? Skip it: the size comes from the tape shots.");
    expect(shotChecklist(0).map((c) => c.label)).toContain("Tag (if it has one)");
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
  it("wired: iPhone camera shots + SKU card button + wake lock; page analyses finished items while shooting", () => {
    const cam = readFileSync("src/components/BatchCamera.tsx", "utf8");
    expect(cam).toContain('aria-label="Take the SKU photo"');
    expect(cam).toContain('capture="environment"');
    expect(cam).toContain('wakeLock?.request("screen")');
    expect(cam).not.toContain("getUserMedia");
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain("preAnalyzeFinished(idx + 1, photo);");
    expect(page).toContain("const early = preAnalyzed.current.get(gk);");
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
    expect(templateSummary(s.templates["t-shirt"])).toBe("lowest offer 85% · category Tees · Department: Men");
    const html = renderToStaticMarkup(createElement(TemplatesEditor, { templates: s.templates, onSave: () => {} }));
    expect(html).toContain("Example: every t-shirt");
    expect(html).toContain("t-shirt");
    expect(readFileSync("src/lib/jobs/processors.ts", "utf8")).toContain("applyTemplateSpecifics(analysis, tpl)");
    expect(readFileSync("src/app/batch-upload/page.tsx", "utf8")).toContain("applyTemplateSpecifics(raw, templateFor(speed, raw.itemType))");
  });
});

describe("camera SKU card role (Dec 4 regression: card-first gave each item the NEXT item's SKU)", () => {
  it("a card before any photo starts the item; after photos it ends it (card last) or starts the next (card first)", () => {
    expect(cardRoleFor(0, null)).toBe("next");
    expect(cardRoleFor(0, "last")).toBe("next");
    expect(cardRoleFor(3, "last")).toBe("prev");
    expect(cardRoleFor(3, null)).toBe("prev");
    expect(cardRoleFor(3, "first")).toBe("next");
  });
  it("Settings First/Last win; Automatic learns from the session's first card", () => {
    expect(sessionCardMode("first", "last")).toBe("first");
    expect(sessionCardMode("last", "first")).toBe("last");
    expect(sessionCardMode("auto", "first")).toBe("first");
    expect(sessionCardMode(undefined, null)).toBeNull();
  });
  it("card-first session: every item gets its own card", () => {
    // 0 card A, 1-2 item A, 3 card B, 4-5 item B -- roles as the camera now records them
    const owner = new Map<number, "prev" | "next">([[0, cardRoleFor(0, null)], [3, cardRoleFor(2, sessionCardMode("auto", "first"))]]);
    const groups = finishedGroups(new Set([0, 3]), new Set(), 6, true);
    expect(groups).toEqual([[1, 2], [4, 5]]);
    expect(groups.map((g) => cardFor(g, owner))).toEqual([0, 3]);
  });
});

