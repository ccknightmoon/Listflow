import { describe, expect, it } from "vitest";
import { buildReplyPrompt, cleanReply, REPLY_TEMPLATES } from "./reply-draft";

describe("AI reply drafts", () => {
  it("prompt uses only listing facts and forbids inventing / discounts / off-eBay", () => {
    const p = buildReplyPrompt({ question: "What's the pit to pit?", title: "Lacoste Polo", price: 34, measurements: "Pit to pit 22 in" });
    expect(p).toContain("Pit to pit 22 in");
    expect(p).toContain("never invent");
    expect(p).toContain("Never promise a discount");
    expect(p).toContain("outside eBay");
  });
  it("cleans quotes and contact info", () => {
    expect(cleanReply('"Hi! Email me at a@b.com or 305-555-1234 :)"')).toBe("Hi! Email me at  or  :)");
  });
  it("has templates", () => {
    expect(REPLY_TEMPLATES.length).toBeGreaterThanOrEqual(5);
  });
});

describe("buyer details never reach the AI", () => {
  it("redacts emails, phones, order and tracking numbers, addresses and the buyer ID", async () => {
    const { redactBuyerText } = await import("./reply-draft");
    const t = redactBuyerText("Hi it's vintagefan_88, email me jo@x.com or 305-555-1234. Order 12-34567-89012 to 120 SW 8th St, tracking 9400111899223344556677", "vintagefan_88");
    expect(t).not.toMatch(/jo@x|555|12-34567|8th St|9400111|vintagefan/);
    expect(t).toMatch(/\[email\].*\[phone\].*\[order number\].*\[address\].*\[number\]/);
    expect(buildReplyPrompt({ question: "Does it fit a 40 chest?", buyer: "bob" })).toContain("Does it fit a 40 chest?");
  });
});

describe("review replies", () => {
  it("uses listing facts, bans promises and hides the buyer's name", async () => {
    const { buildReviewReplyPrompt } = await import("./reply-draft");
    const p = buildReviewReplyPrompt({ question: "bob_77 here, what size?", buyer: "bob_77", rating: "POSITIVE", size: "M" });
    expect(p).toContain("Tagged size: M");
    expect(p).toMatch(/promise refunds/);
    expect(p).not.toContain("bob_77");
  });
  it("strips links", () => {
    expect(cleanReply("Thanks! https://x.com/a")).toBe("Thanks!");
  });
});
