import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReviewCard from "./ReviewCard";
import type { ReviewCardData } from "@/lib/review-replies";

const base: ReviewCardData = { feedbackId: "1", commentType: "POSITIVE", text: "What size is it?", buyer: "b", enteredAt: "2026-12-20T00:00:00Z", listingId: "1", listingTitle: "Polo", replied: false, reply: null, automated: false, needsReply: true, reason: "Asks a question", suggestion: "It's tagged size M.", missing: null, thumbnail: null };
const html = (o: Partial<ReviewCardData>, text?: string) => renderToStaticMarkup(createElement(ReviewCard, { review: { ...base, ...o }, text, busy: false, onText: () => {}, onPost: () => {}, onNoReply: () => {} }));

describe("review card", () => {
  it("a review that needs an answer opens with the suggestion in the box", () => {
    const h = html({});
    expect(h).toContain("tagged size M.</textarea>");
    expect(h).toMatch(/Post reply.*New suggestion.*No reply needed/);
    expect(html({}, "Mine")).toContain(">Mine</textarea>");
  });
  it("praise only offers Say thanks; answered shows the reply; automated has no reply at all", () => {
    expect(html({ needsReply: false, reason: null })).toMatch(/Say thanks/);
    expect(html({ needsReply: false, reason: null })).not.toContain("textarea");
    const done = html({ replied: true, reply: "Thanks!", needsReply: false });
    expect(done).toContain("Your reply");
    expect(done).not.toMatch(/textarea|<button/);
    expect(html({ automated: true, needsReply: false })).not.toContain("<button");
  });
});
