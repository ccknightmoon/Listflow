import { describe, expect, it, vi } from "vitest";
import { cleanFeedbackText, leaveFeedbackBody, leavePositiveFeedback, needsReply, parseAwaiting, parseReceived, replyDraft, replyToFeedback } from "./ebay-feedback";

const entry = (o: Record<string, unknown>) => ({ feedbackId: "f1", commentType: "NEGATIVE", feedbackComment: { commentText: "Arrived late" }, providerUserDetail: { userId: "buyer1" }, feedbackEnteredDate: "2026-12-01T00:00:00Z", orderLineItemSummary: { listingId: "111", listingTitle: "Jacket" }, ...o });

describe("ebay feedback", () => {
  it("parses received feedback and picks what needs a reply", () => {
    const list = parseReceived({ feedbackEntries: [entry({}), entry({ feedbackId: "f2", commentType: "POSITIVE" }), entry({ feedbackId: "f3", replyComment: { commentText: "Sorry" } }), entry({ feedbackId: "f4", automatedFeedback: true }), { commentType: "BAD" }] });
    expect(list.map((f) => f.feedbackId)).toEqual(["f1", "f2", "f3", "f4"]);
    expect(list[0]).toMatchObject({ buyer: "buyer1", text: "Arrived late", listingId: "111", replied: false });
    expect(needsReply(list).map((f) => f.feedbackId)).toEqual(["f1"]);
  });
  it("parses awaiting items and builds the leave body", () => {
    const items = parseAwaiting({ lineItems: [{ listingId: "1", transactionId: "2", listingTitle: "Tee" }, { listingId: "" }] });
    expect(items).toEqual([{ orderLineItemId: "1-2", listingId: "1", transactionId: "2", title: "Tee" }]);
    expect(leaveFeedbackBody(items[0], "Thanks")).toEqual({ orderLineItemId: "1-2", listingId: "1", transactionId: "2", commentType: "POSITIVE", commentText: "Thanks" });
  });
  it("drafts a calm reply that fits eBay's limit", () => {
    expect(replyDraft({ commentType: "NEGATIVE", text: "Shipping was slow" })).toMatch(/shipping/);
    expect(replyDraft({ commentType: "NEUTRAL", text: "runs small" })).toMatch(/fit/);
    expect(replyDraft({ commentType: "NEUTRAL", text: "x".repeat(900) }).length).toBeLessThanOrEqual(500);
  });
  it("cleans text", () => {
    expect(cleanFeedbackText(" <b>Hi</b>  there ")).toBe("Hi there");
    expect(cleanFeedbackText("")).toBeNull();
    expect(cleanFeedbackText("x".repeat(501))).toBeNull();
  });
  it("treats 409 on leave as already done and 403 on reply as not allowed", async () => {
    expect(await leavePositiveFeedback({ orderLineItemId: "1-2", listingId: "1", transactionId: "2", title: "" }, "t", vi.fn(async () => ({ status: 409, data: {} })))).toEqual({ success: true, already: true });
    const r = await replyToFeedback("f", "b", "t", vi.fn(async () => ({ status: 403, data: {} })));
    expect(r.success).toBe(false);
  });
});
