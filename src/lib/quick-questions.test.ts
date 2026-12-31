import { describe, expect, it } from "vitest";
import { otherPrice, quickQuestions } from "./quick-questions";
import { decidePrice } from "./price-autopilot";
import { suggestSkus } from "./sku-run";
import { currentConfidence } from "./ai-result";
import { titleIssues } from "./seo-title";
import type { PriceSuggestion } from "./pricing";

const base = { price: 27.99, size: "L" };
const comps = (avgSold: number, suggestedPrice: number, n = 10): PriceSuggestion => ({ suggestedPrice, avgSold, activeRangeLow: 1, activeRangeHigh: 999, sellOdds: "Medium", comparableSoldCount: 0, comparableActiveCount: n });
const kind = { basis: "kind" as const, count: 690, median: 27.99, low: 20, high: 40, kindLabel: "T-shirts" };

describe("doubts become one-tap questions (Dec 31)", () => {
  it("a price far over the usual offers both, with the real autopilot's words", () => {
    const p = decidePrice(comps(150, 120), null, { similar: null, kind, brandMatters: false });
    expect(otherPrice(p.priceWarning!)).toEqual({ price: 27.99, whose: "usual" });
    const { questions, rest } = quickQuestions({ ...base, price: p.suggestedPrice, reasons: [p.priceWarning!] });
    expect(rest).toEqual([]);
    expect(questions).toEqual([{ key: "price", text: "Which price? eBay sellers ask far more than you usually do.", choices: [{ label: "$149.99 like eBay", value: "149.99" }, { label: "$27.99 as usual", value: "27.99" }] }]);
  });
  it("a usual price under eBay's offers both too", () => {
    const p = decidePrice(comps(50, 40), null, { similar: null, kind, brandMatters: false });
    expect(p.priceWarning).toContain("under today's eBay prices");
    const q = quickQuestions({ ...base, reasons: [p.priceWarning!] }).questions[0];
    expect(q.choices.map((c) => c.value)).toEqual(["27.99", "39.99"]);
  });
  it("a guess asks if it's right; no price at all stays in words", () => {
    const reasons = ["The price is a guess: check it"];
    expect(quickQuestions({ ...base, reasons }).questions[0].choices).toEqual([{ label: "$27.99 is right", value: "27.99" }]);
    expect(quickQuestions({ price: null, reasons })).toEqual({ questions: [], rest: reasons });
  });
  it("one size question for both size notes", () => {
    const reasons = [`Couldn't read the size on the tag, so Size L is a guess from the measurements (22" pit to pit, by your own sizes). Check the tag photo.`, `Between L and XL by the measurements (22" pit to pit): check which fits.`];
    const { questions, rest } = quickQuestions({ ...base, reasons });
    expect(rest).toEqual([]);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({ key: "size", text: `Which size? The tag is hard to read. It measures 22" pit to pit.`, choices: [{ value: "L" }, { value: "XL" }] });
    expect(quickQuestions({ ...base, size: "2XL", reasons: [reasons[0]] }).questions[0].choices.map((c) => c.value)).toEqual(["XL", "2XL", "3XL"]);
    expect(quickQuestions({ ...base, reasons: [reasons[0]], sizeOptions: ["M", "L"] }).questions[0].choices.map((c) => c.value)).toEqual(["M", "L"]);
  });
  it("a picked size is no doubt any more", () => {
    const r = { suggestedTitle: "RedHead Polo Shirt Large", itemSpecifics: { Brand: ["RedHead"], Size: ["L"] }, evidence: { brandFromTag: true, sizeFromTag: false }, issues: [`Couldn't read the size on the tag, so Size L is a guess from the measurements (22" pit to pit). Check the tag photo.`, `Between L and XL by the measurements (22" pit to pit): check which fits.`] };
    expect(currentConfidence(r, 5).ready).toBe(false);
    expect(currentConfidence({ ...r, sizeChecked: true }, 5)).toMatchObject({ ready: true, score: 100 });
  });
  it("genuine, duplicate, mixed: the seller's own yes", () => {
    const { questions, rest } = quickQuestions({ ...base, reasons: [`Confirm this Supreme is genuine (tick "I checked it's genuine")`, "Looks like SKU 1705 (live on eBay): same photo.", "Check the photos: they look like more than one item"] });
    expect(questions.map((q) => q.key)).toEqual(["mixed", "genuine", "duplicate"]);
    expect(questions[1].text).toContain("Is this Supreme genuine?");
    expect(rest).toEqual([]);
  });
  it("anything without a safe answer stays in words", () => {
    const reasons = ["Confirm the eBay category", "Brand wasn't read from a tag — check it", "Set a price"];
    expect(quickQuestions({ ...base, reasons })).toEqual({ questions: [], rest: reasons });
    expect(quickQuestions({ ...base, reasons: ["No SKU yet: type it in"] }).rest).toHaveLength(1);
  });
  it("a screen only asks what it can save", () => {
    const reasons = ["No SKU yet: type it in"];
    expect(quickQuestions({ ...base, reasons, skuSuggest: "1952", can: ["price", "size"] }).rest).toEqual(reasons);
  });
});

describe("SKU offers (Dec 31: two items both offered 1952)", () => {
  it("fills an exact gap by the row, whatever one photo reads", () => {
    expect(suggestSkus(["1951", null, null, "1954"], [null, { read: "1952" }, { expected: "1952", read: "1952" }, null])).toEqual([null, "1952", "1953", null]);
  });
  it("never offers a number twice or one that's taken", () => {
    expect(suggestSkus(["1951", null, null, "1960"], [null, { read: "1952" }, { read: "1952" }, null])).toEqual([null, "1952", null, null]);
    expect(suggestSkus([null, "7"], [{ expected: "7" }, null])).toEqual(["6", null]);
  });
});

it("a brand written another way is still the brand (Abercrombie and Fitch)", () => {
  expect(titleIssues("Abercrombie and Fitch T-Shirt Men's Medium", { Brand: ["Abercrombie & Fitch"], Size: ["M"] })).toEqual([]);
  expect(titleIssues("Levis 501 Size M", { Brand: ["Levi's"], Size: ["M"] })).toEqual([]);
  expect(titleIssues("Fitch T-Shirt Medium", { Brand: ["Abercrombie & Fitch"], Size: ["M"] })).toHaveLength(1);
});
