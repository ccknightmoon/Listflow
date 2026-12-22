import { describe, expect, it } from "vitest";
import type { CommentType, ReceivedFeedback } from "./ebay-feedback";
import { askedAbout, factAnswer, factsFromDraft, missingFact, parseReviewsDone, publicReplyProblem, readReview, reviewCard, reviewCounts, suggestReviewReply } from "./review-replies";

const read = (text: string, commentType: CommentType = "POSITIVE") => readReview({ text, commentType });

describe("which reviews need a reply", () => {
  it.each([
    ["Great seller, fast shipping, thanks!", "shipping"],
    ["A+++", "general"],
    ["Love this shirt! Exactly as described.", "item"],
    ["Item was carefully packaged and arrived quickly", "packaging"],
    ["Great packaging, fast shipping", "packaging"],
    ["Fits great, thank you", "size"],
    ["No stains, no holes, just as described", "general"],
    ["Can't go wrong with this seller", "general"],
    ["Awesome late 90s tee, love it", "item"],
    ["Whole order arrived fast", "shipping"],
    ["Smells great and clean, love it", "item"],
    ["Wasn't too small at all, perfect fit", "size"],
    ["What a great seller!", "general"],
  ])("leaves praise alone: %s", (text, topic) => {
    expect(read(text)).toMatchObject({ needsReply: false, problem: false, reason: null, topic });
  });
  it.each([
    ["Nice shirt but the packaging was ripped", "packaging"],
    ["Package arrived open and wet", "packaging"],
    ["Packaging could be better", "packaging"],
    ["Came in just a grocery bag", "packaging"],
    ["Good seller but has a small stain on the sleeve", "condition"],
    ["Runs small but nice", "size"],
    ["It doesn't fit", "size"],
    ["Took forever to arrive", "shipping"],
    ["Never arrived", "shipping"],
    ["Not as described", "described"],
    ["Sent the wrong size", "described"],
    ["Very disappointed", "general"],
  ])("a problem inside a positive counts: %s", (text, topic) => {
    expect(read(text)).toMatchObject({ needsReply: true, problem: true, topic });
  });
  it("questions, unclear packaging and any neutral/negative need a reply", () => {
    expect(read("What size is it?")).toMatchObject({ topic: "question", reason: "Asks a question", needsReply: true });
    expect(read("Item was packaged in a poly bag in the mail")).toMatchObject({ topic: "packaging", problem: false, needsReply: true });
    expect(read("ok", "NEUTRAL")).toMatchObject({ needsReply: true, reason: "Neutral" });
    expect(read("", "NEGATIVE")).toMatchObject({ needsReply: true, reason: "Negative" });
  });
});

const facts = factsFromDraft({
  title: "adidas Polo", item_type: "Polo", size: "M", material: null,
  item_specifics: { aspects: { Material: ["Cotton", "Polyester"] }, measurements: [{ key: "pitToPit", inches: 21.25, approx: false }, { key: "length", inches: 27.25, approx: true }] },
});

describe("answers come only from saved facts", () => {
  it("size and measurements, decimals intact", () => {
    expect(facts.measurements).toEqual(['Pit to pit: 21.25"', 'Length: 27.25" (approx.)']);
    expect(factAnswer("What size is it?", facts)).toBe(`It's tagged size M. Measured laid flat: Pit to pit 21.25", Length 27.25" (approx.).`);
    expect(factAnswer("What's the pit to pit?", facts)).toContain('21.25"');
    expect(factAnswer("what material is this", facts)).toBe("The tag says Cotton, Polyester.");
  });
  it("says what's missing instead of guessing", () => {
    expect(factAnswer("What size is it?", {})).toBeNull();
    expect(missingFact("What size is it?", {})).toMatch(/size isn't saved/);
    expect(missingFact("Where is my order?", {})).toBeNull();
    expect(askedAbout("Do you ship to Canada?")).toBeNull();
  });
});

describe("suggested replies", () => {
  const s = (text: string, type: CommentType = "POSITIVE", f = facts) => suggestReviewReply({ text, commentType: type }, f);
  it("answers the size question from the listing", () => {
    expect(s("What size is it?").text).toMatch(/^Thank you for asking! It's tagged size M\./);
    expect(s("What size is it?", "POSITIVE", {})).toMatchObject({ missing: expect.stringMatching(/size/) });
  });
  it("praise gets thanks, never an apology", () => {
    expect(s("Carefully packaged, thanks").text).toBe("Thank you! I'm glad it arrived well packed. Enjoy it!");
    expect(s("Love this shirt").text).toBe("Thank you! So glad you like the polo. Enjoy it!");
    expect(s("A+").text).not.toMatch(/sorry/i);
  });
  it("problems get a calm reply with no promises, links or contact details", () => {
    for (const t of ["Bag was torn", "has a stain", "too small", "took forever", "not as described", "bad"]) {
      const r = s(t, "NEGATIVE").text;
      expect(r).toMatch(/message me on eBay/);
      expect(r).not.toMatch(/refund|return|discount|guarantee|promise/i);
      expect(publicReplyProblem(r)).toBeNull();
      expect(r.length).toBeLessThanOrEqual(200);
    }
  });
});

describe("the list", () => {
  const now = Date.parse("2026-12-22T00:00:00Z");
  const f = (o: Partial<ReceivedFeedback>): ReceivedFeedback => ({ feedbackId: "1", commentType: "NEGATIVE", text: "torn", buyer: "b", enteredAt: "2026-12-20T00:00:00Z", listingId: "1", listingTitle: null, replied: false, reply: null, automated: false, ...o });
  it("answered, automated, old and dismissed reviews don't wait for a reply", () => {
    const needs = (o: Partial<ReceivedFeedback>, done: string[] = []) => reviewCard(f(o), { title: "Tee", thumbnail_url: "x" }, new Set(done), now).needsReply;
    expect(needs({})).toBe(true);
    expect(needs({ replied: true })).toBe(false);
    expect(needs({ automated: true })).toBe(false);
    expect(needs({ enteredAt: "2026-06-01T00:00:00Z" })).toBe(false);
    expect(needs({ enteredAt: null })).toBe(false);
    expect(needs({}, ["1"])).toBe(false);
    expect(reviewCard(f({}), { title: "Tee" }, new Set(), now).listingTitle).toBe("Tee");
  });
  it("counts the last 90 days and reads the dismissed list safely", () => {
    expect(reviewCounts([f({}), f({ commentType: "POSITIVE" }), f({ enteredAt: "2025-01-01" })], now)).toEqual({ positive: 1, neutral: 0, negative: 1 });
    expect(parseReviewsDone({ reviewsDone: ["1", 2, "<x>"] })).toEqual(["1"]);
    expect(parseReviewsDone(null)).toEqual([]);
  });
  it("blocks links, emails and phone numbers in public replies, not measurements", () => {
    expect(publicReplyProblem("see www.shop.com")).toBeTruthy();
    expect(publicReplyProblem("me@x.com")).toBeTruthy();
    expect(publicReplyProblem("call 305-555-1234")).toBeTruthy();
    expect(publicReplyProblem('Pit to pit 21.25", Length 27.25". Enjoy it!Thanks.')).toBeNull();
  });
});
