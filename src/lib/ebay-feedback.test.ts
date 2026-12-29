import { describe, expect, it, vi } from "vitest";
import { cleanFeedbackText, leaveFeedbackBody, fetchReceivedTrading, fetchReviews, leavePositiveFeedback, parseAwaiting, parseReceived, parseTradingFeedback, replyToFeedback } from "./ebay-feedback";

const entry = (o: Record<string, unknown>) => ({ feedbackId: "f1", commentType: "NEGATIVE", feedbackComment: { commentText: "Arrived late" }, providerUserDetail: { userId: "buyer1" }, feedbackEnteredDate: "2026-12-01T00:00:00Z", orderLineItemSummary: { listingId: "111", listingTitle: "Jacket" }, ...o });

describe("ebay feedback", () => {
  it("parses received feedback", () => {
    const list = parseReceived({ feedbackEntries: [entry({}), entry({ feedbackId: "f2", commentType: "POSITIVE" }), entry({ feedbackId: "f3", replyComment: { commentText: "Sorry" } }), entry({ feedbackId: "f4", automatedFeedback: true }), { commentType: "BAD" }] });
    expect(list.map((f) => f.feedbackId)).toEqual(["f1", "f2", "f3", "f4"]);
    expect(list[0]).toMatchObject({ buyer: "buyer1", text: "Arrived late", listingId: "111", replied: false });
    expect(list[2]).toMatchObject({ replied: true, reply: "Sorry" });
    expect(list[3].automated).toBe(true);
  });
  it("parses awaiting items and builds the leave body", () => {
    const items = parseAwaiting({ lineItems: [{ listingId: "1", transactionId: "2", listingTitle: "Tee" }, { listingId: "" }] });
    expect(items).toEqual([{ orderLineItemId: "1-2", listingId: "1", transactionId: "2", title: "Tee" }]);
    expect(leaveFeedbackBody(items[0], "Thanks")).toEqual({ orderLineItemId: "1-2", listingId: "1", transactionId: "2", commentType: "POSITIVE", commentText: "Thanks" });
  });
  it("cleans text", () => {
    expect(cleanFeedbackText(" <b>Hi</b>  there ")).toBe("Hi there");
    expect(cleanFeedbackText("")).toBeNull();
    expect(cleanFeedbackText("x".repeat(501))).toBeNull();
  });
  it("treats 409 on leave as already done and 403 on reply as not allowed", async () => {
    expect(await leavePositiveFeedback({ orderLineItemId: "1-2", listingId: "1", transactionId: "2", title: "" }, "t", vi.fn(async () => ({ status: 409, data: {} })))).toEqual({ success: true, already: true });
    const r = await replyToFeedback("f", "b", "t", true, vi.fn(async () => ({ status: 403, data: {} })));
    expect(r.success).toBe(false);
  });
});

const detail = (id: string, o: Record<string, string> = {}) => {
  const t: Record<string, string> = { CommentingUser: "buyer1", CommentingUserScore: "12", CommentText: "Great", CommentTime: "2026-12-20T10:00:00.000Z", CommentType: "Positive", ItemID: "111", Role: "Seller", FeedbackID: id, ItemTitle: "<![CDATA[Levi's &amp; Co Tee]]>", ...o };
  return `<FeedbackDetail>${Object.entries(t).map(([k, v]) => `<${k}>${v}</${k}>`).join("")}</FeedbackDetail>`;
};
const xml = (inner: string) => `<GetFeedbackResponse><Ack>Success</Ack><FeedbackDetailArray>${inner}</FeedbackDetailArray><FeedbackDetailItemTotal>9</FeedbackDetailItemTotal></GetFeedbackResponse>`;

describe("reviews with the base eBay access (Trading)", () => {
  it("reads every review: type, buyer, item, reply; skips withdrawn and as-a-buyer ones", () => {
    const list = parseTradingFeedback(xml(detail("1") + detail("2", { CommentType: "Negative", CommentText: "Bag was torn &amp; wet", FeedbackResponse: "Sorry!" }) + detail("3", { CommentType: "Withdrawn" }) + detail("4", { Role: "Buyer" }) + detail("5", { CommentText: "Order completed successfully - tracked and on time" })));
    expect(list.map((f) => f.feedbackId)).toEqual(["1", "2", "5"]);
    expect(list[0]).toMatchObject({ buyer: "buyer1", commentType: "POSITIVE", listingId: "111", listingTitle: "Levi's & Co Tee", replied: false, reply: null, automated: false });
    expect(list[1]).toMatchObject({ commentType: "NEGATIVE", text: "Bag was torn & wet", replied: true, reply: "Sorry!" });
    expect(list[2].automated).toBe(true);
  });
  it("uses the base access without the permission, and when the new API fails", async () => {
    const rest = vi.fn(async () => { throw new Error("down"); });
    const trading = vi.fn(async () => parseTradingFeedback(xml(detail("old", { CommentTime: "2026-01-01T00:00:00Z" }) + detail("new"))));
    expect((await fetchReviews("me", false, { rest, trading })).map((f) => f.feedbackId)).toEqual(["new", "old"]);
    expect(rest).not.toHaveBeenCalled();
    expect(await fetchReviews("me", true, { rest, trading })).toHaveLength(2);
    expect(rest).toHaveBeenCalledOnce();
  });
  it("an eBay error is an error, not an empty list", async () => {
    await expect(fetchReceivedTrading(vi.fn(async () => ({ status: 200, body: "<Ack>Failure</Ack><Errors><LongMessage>Auth token is expired</LongMessage></Errors>" })))).rejects.toThrow("Auth token is expired");
  });
  it("posts one escaped reply and passes on eBay's refusal", async () => {
    const trading = vi.fn(async (call: string, body: string) => { void call; void body; return { status: 200, body: "<Ack>Success</Ack>" }; });
    const rest = vi.fn();
    expect(await replyToFeedback("99", "b<1", "Tom & I say thanks", false, rest, trading)).toEqual({ success: true });
    expect(rest).not.toHaveBeenCalled();
    expect(trading.mock.calls[0][0]).toBe("RespondToFeedback");
    expect(trading.mock.calls[0][1]).toContain("<FeedbackID>99</FeedbackID><TargetUserID>b&lt;1</TargetUserID><ResponseType>Reply</ResponseType><ResponseText>Tom &amp; I say thanks</ResponseText>");
    expect(await replyToFeedback("99", "b", "t", false, rest, vi.fn(async () => ({ status: 200, body: "<Ack>Failure</Ack><LongMessage>Already responded</LongMessage>" })))).toEqual({ success: false, error: "Already responded" });
  });
});
