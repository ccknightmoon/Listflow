// "Could be rare": what counts as an answer, when it's worth a question, and
// that it can never hold up or break the normal read.
import { afterEach, describe, expect, it, vi } from "vitest";
const post = vi.hoisted(() => vi.fn());
vi.mock("./openai-request", () => ({ openAIPost: post }));
import { rareApplies, rareFacts, rareHintOf, rareLowOf, rareReason, soldSearchUrl } from "./rare-check";
import { askRare, withRare } from "./rare-check-server";
import { autoListGate, readyCheck } from "./auto-list";
import { quickQuestions } from "./quick-questions";

const yes = (o: Record<string, unknown> = {}) => ({ rare: "yes", why: "Original 1998 DMX tour shirt, rap tees are collected", check: "the copyright line under the print", low: 150, search: "DMX 1998 tour shirt", ...o });
const hint = rareHintOf(yes())!;
const ready = { confidence: { score: 95, ready: true, status: "ready" as const, reasons: [] }, blockers: [], priceOk: true, sellerPriced: false, duplicate: false, hasSku: true, requireSku: true, priceSource: "comps" as const, comparableActiveCount: 20 };

describe("the answer", () => {
  it("keeps a clear yes that names the thing", () => {
    expect(hint).toEqual({ why: "Original 1998 DMX tour shirt, rap tees are collected", check: "the copyright line under the print", low: 150, search: "DMX 1998 tour shirt" });
    expect(rareHintOf(yes({ low: "120" }))?.low).toBe(120);
  });
  it("anything else is silence", () => {
    for (const a of [null, "yes", {}, yes({ rare: "no" }), yes({ rare: "maybe" }), yes({ why: "" }), yes({ low: null }), yes({ low: "a lot" }), yes({ low: 40 }), yes({ low: 99999 })]) expect(rareHintOf(a)).toBeNull();
  });
  it("age, stitching or a big print alone is no reason", () => {
    for (const why of ["Vintage 90s single stitch tee", "Rare 1994 graphic t-shirt made in USA", "Old double sided print, sought after"]) expect(rareHintOf(yes({ why }))).toBeNull();
  });
});

describe("when it asks", () => {
  // Real items: what Listflow suggested, and the price Sel gave it.
  const RAISED = [[29.99, 249.99], [125, 849.99], [24.99, 149.99], [28.99, 149.99], [21, 99.99], [27.99, 97.99], [24.99, 64.99], [41, 99.99]];
  it("asks when the careful low end is about what Sel chose", () => {
    for (const [ai, sel] of RAISED) expect(rareApplies(sel, ai)).toBe(true);
  });
  it("stays quiet when the price is already in the right place, or the gain is small", () => {
    for (const [low, price] of [[150, 149.99], [150, 99.99], [50, 27.99], [60, 31]]) expect(rareApplies(low, price)).toBe(false);
    expect(rareReason(hint, null)).toBeNull();
    expect(rareReason(undefined, 20)).toBeNull();
  });
});

describe("on the card", () => {
  const reason = rareReason(hint, 29.99)!;
  it("holds the item, and keeps it from listing by itself", () => {
    expect(rareLowOf(reason)).toBe(150);
    expect(readyCheck({ ...ready }).ready).toBe(true);
    expect(readyCheck({ ...ready, priceWarning: reason })).toEqual({ ready: false, reasons: [{ field: "Price", message: reason }] });
    expect(autoListGate({ ...ready, priceWarning: reason, listedOrListing: false, undone: false, ebayCheck: "ok" }).ok).toBe(false);
    // A price the seller typed or confirmed settles it.
    expect(readyCheck({ ...ready, priceWarning: reason, sellerPriced: true }).ready).toBe(true);
  });
  it("is one question with one tap, and a look at sold listings", () => {
    const q = quickQuestions({ reasons: [reason], price: 29.99, soldSearch: hint.search });
    expect(q.rest).toEqual([]);
    expect(q.questions).toEqual([{
      key: "price",
      text: "Could be rare: Original 1998 DMX tour shirt, rap tees are collected. Copies may sell for $150 or more. Check: the copyright line under the print.",
      choices: [{ label: "Keep $29.99", value: "29.99" }, { label: "Make it $149.99", value: "149.99" }],
      link: { label: "See what they sold for on eBay", href: "https://www.ebay.com/sch/i.html?_nkw=DMX%201998%20tour%20shirt&LH_Sold=1&LH_Complete=1" },
    }]);
    expect(soldSearchUrl("")).toBeNull();
  });
  it("is gone once the price was raised", () => {
    expect(quickQuestions({ reasons: [reason], price: 149.99 })).toEqual({ questions: [], rest: [] });
  });
});

describe("the separate look", () => {
  afterEach(() => { post.mockReset(); vi.unstubAllEnvs(); });
  const says = (a: unknown) => post.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(a) } }] });
  it("sends what was read and one photo", async () => {
    says(yes());
    const photo = { type: "image_url" as const, image_url: { url: "https://x/1.jpg", detail: "low" } };
    expect(await askRare("k", { subject: "DMX 1998", tag: { brand: "Giant" }, eraGuess: "90s" }, photo)).toEqual(hint);
    const content = post.mock.calls[0][1].messages[0].content;
    expect(content[0].text).toContain("subject: DMX 1998\ntag: {\"brand\":\"Giant\"}");
    expect(content[1]).toEqual(photo);
    expect(rareFacts({ subject: 5 })).toBe("");
  });
  it("a failure, nonsense or the off switch just means no warning", async () => {
    post.mockRejectedValue(new Error("429"));
    expect(await askRare("k", {}, null)).toBeUndefined();
    post.mockResolvedValue({ choices: [{ message: { content: "sure!" } }] });
    expect(await askRare("k", {}, null)).toBeUndefined();
    vi.stubEnv("AI_RARE_CHECK", "0");
    post.mockClear();
    expect(await askRare("k", {}, null)).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });
  it("is never waited for longer than a moment, and never changes the read", async () => {
    const read = { suggestedTitle: "T" };
    const t: Record<string, number> = {};
    expect(await withRare(read, new Promise(() => {}), t, 10)).toBe(read);
    expect(t.rare).toBe(-1);
    expect(await withRare(read, Promise.resolve(null), t)).toBe(read);
    expect(t.rare).toBe(0);
    expect(await withRare(read, Promise.resolve(hint), t)).toEqual({ ...read, rare: hint });
    expect(t.rare).toBe(150);
  });
});
