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
