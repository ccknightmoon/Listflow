import { describe, it, expect } from "vitest";
import { decisionsWithProblems, listingProblem, type ProblemInput } from "./listing-problem-fix";
import { liveSkuText } from "./sku-live-core";
import { NO_SKU_MESSAGE } from "./sku-assign";
import type { ReviewItem } from "./review-queue";

const base: ProblemInput = { failed: true, error: null, sku: "1905", requireSku: true, fields: [], blockers: [] };
const kinds = (p: Partial<ProblemInput>) => listingProblem({ ...base, ...p })?.steps.map((s) => s.kind);

describe("listingProblem", () => {
  it("Sel's camo tee: no SKU, then fixed once it has one", () => {
    expect(kinds({ sku: null, error: NO_SKU_MESSAGE })).toEqual(["sku"]);
    expect(listingProblem({ ...base, error: NO_SKU_MESSAGE })).toMatchObject({ headline: "Fixed", steps: [] });
  });
  it("a SKU that needs a yes, until the seller gives it", () => {
    const error = liveSkuText("1905", { itemId: "1", title: "Polo" }).message;
    expect(kinds({ error })).toEqual(["skuConfirm"]);
    expect(kinds({ error: liveSkuText("1905", { itemId: "1", title: "Polo", ebaySku: "1705" }).message })).toEqual(["skuConfirm"]);
    expect(kinds({ error, skuOk: true })).toEqual([]);
    expect(kinds({ error, sku: "1906" })).toEqual([]);
  });
  it("eBay names a field: shown with eBay's list, gone once the value changed", () => {
    const error = '"9" is not a valid value for Size. Select a value from the available options. (code 21920468)';
    const optionsFor = () => ({ options: ["L", "XL"], strict: true });
    expect(listingProblem({ ...base, error, currentValue: () => ["9"], optionsFor })!.steps).toEqual([{ kind: "field", aspect: "Size", options: ["L", "XL"], strict: true, text: 'eBay won\'t take "9" for Size.' }]);
    expect(kinds({ error, currentValue: () => ["L"], optionsFor })).toEqual([]);
  });
  it("a missing field isn't said twice (own check, eBay's words, blocker)", () => {
    expect(kinds({
      error: "The item specific Department is missing. Add Department to this listing.",
      fields: [{ aspect: "Department", kind: "missing", options: [], message: "" }],
      blockers: ["Fill eBay's required specifics: Department"],
    })).toEqual(["field"]);
  });
  it("weak signal: nothing to fix, try again", () => {
    const p = listingProblem({ ...base, error: "No connection. Check your signal." })!;
    expect(p.steps).toEqual([]);
    expect(p.note).toContain("try again");
  });
  it("anything else shows eBay's own words", () => {
    expect(listingProblem({ ...base, error: "This item can't be sold in this category." })!.steps).toEqual([{ kind: "details", text: "This item can't be sold in this category." }]);
  });
  it("photos, price and category each get their own fix", () => {
    expect(kinds({ photosFailed: true, blockers: ["Set a price", "Confirm the eBay category (it doesn't look right for this item)"] })).toEqual(["photos", "price", "details"]);
  });
  it("not failed and nothing missing: no problem", () => {
    expect(listingProblem({ ...base, failed: false })).toBeNull();
    expect(listingProblem({ ...base, failed: false, sku: null })!.headline).toBe("This can't list yet");
  });
});

describe("decisionsWithProblems", () => {
  const item = (draftId: string, extra: Partial<ReviewItem> = {}): ReviewItem => ({ draftId, title: draftId, thumbnail: null, price: 1, ready: true, reasons: [], ...extra });
  const problem = { headline: "x", steps: [], note: null };
  it("an approved item that failed is open again; skipped, fine and sending ones aren't", () => {
    const d = { a: "approve", b: "hold", c: "approve", e: "approve" } as const;
    expect(decisionsWithProblems(d, [item("a", { problem }), item("b", { problem }), item("c"), item("e", { problem, busy: "Saving…" })])).toEqual({ b: "hold", c: "approve", e: "approve" });
    expect(decisionsWithProblems(d, [item("c")])).toBe(d);
  });
});
