import { describe, it, expect } from "vitest";
import { parseReturns, RETURNS_PATH } from "./ebay-returns";

describe("open returns (read-only)", () => {
  it("asks for the seller's open returns", () => {
    expect(RETURNS_PATH).toContain("role=SELLER");
    expect(RETURNS_PATH).toContain("return_state=ALL_OPEN");
  });
  it("maps eBay's fields and puts ones waiting on the seller first", () => {
    const rows = parseReturns({ members: [
      { returnId: "1", buyerLoginName: "ann", state: "ITEM_SHIPPED", creationInfo: { item: { itemId: "111", transactionId: "9" }, reason: "NOT_AS_DESCRIBED", comments: { content: "stain" }, creationDate: { value: "2026-12-01T00:00:00.000Z" } }, sellerResponseDue: {} },
      { returnId: "2", buyerLoginName: "bob", state: "RETURN_REQUESTED", creationInfo: { item: { itemId: "222" }, reason: "NO_LONGER_NEED_ITEM" }, sellerResponseDue: { activityDue: "SELLER_APPROVE_REQUEST", respondByDate: { value: "2026-12-11T00:00:00.000Z" } }, sellerTotalRefund: { estimatedRefundAmount: { value: 25.5, currency: "USD" } } },
    ] });
    expect(rows.map((r) => r.returnId)).toEqual(["2", "1"]);
    expect(rows[0]).toMatchObject({ buyer: "bob", sellerAction: "SELLER_APPROVE_REQUEST", respondBy: "2026-12-11T00:00:00.000Z", refund: 25.5, reason: "no longer need item" });
    expect(rows[1]).toMatchObject({ comments: "stain", itemId: "111", transactionId: "9", sellerAction: null });
  });
});
