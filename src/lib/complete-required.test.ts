import { describe, expect, it } from "vitest";
import { completeRequired } from "./complete-required";
import type { AiResult } from "./ai-result";

const defs = [
  { name: "Size Type", required: true, mode: "SELECTION_ONLY", values: ["Regular", "Big & Tall"], valuesTruncated: false },
  { name: "Size", required: true, mode: "FREE_TEXT", values: ["S", "M", "L", "XL"], valuesTruncated: false },
  { name: "Style", required: true, mode: "FREE_TEXT", values: ["Casual", "Full Zip", "Pullover"], valuesTruncated: false },
  { name: "Department", required: true, mode: "SELECTION_ONLY", values: ["Men", "Unisex Adults"], valuesTruncated: false },
];

const card = (over: Partial<AiResult> = {}) => ({
  suggestedTitle: "Bermuda Dunes Golf Embroidered Sweatshirt", itemType: "Sweatshirt", garmentKind: "top",
  evidence: { brandFromTag: false, sizeFromTag: false },
  itemSpecifics: { Department: ["Unisex Adults"], Brand: ["Unbranded"] },
  missingRequired: ["Size Type", "Size", "Style"],
  issues: ["No size tag seen: pick the size on the card (from the measurements or how it fits)."],
  aspectDefs: defs, measurementsList: [{ key: "pitToPit", inches: 23 }],
  ...over,
}) as unknown as AiResult;

describe("completeRequired (old cards finish by themselves)", () => {
  it("fills Size, Size Type and Style and drops the 'pick the size' line", () => {
    const r = completeRequired(card())!;
    expect(r.itemSpecifics).toMatchObject({ Size: ["M"], "Size Type": ["Regular"], Style: ["Pullover"] });
    expect(r.missingRequired).toEqual([]);
    expect(r.issues!.some((x) => /pick the size/.test(x))).toBe(false);
  });
  it("nothing to do: null (no loop)", () => {
    const once = completeRequired(card())!;
    expect(completeRequired(once)).toBeNull();
    expect(completeRequired(card({ missingRequired: [] }))).toBeNull();
    expect(completeRequired(card({ aspectDefs: [] }))).toBeNull();
  });
});
