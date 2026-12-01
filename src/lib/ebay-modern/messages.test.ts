import { describe, it, expect, vi } from "vitest";
import { questionFromConversation, fetchUnansweredQuestionsModern, conversationsPath } from "./messages";

const conv = (sender: string, over: Record<string, unknown> = {}) => ({
  conversationId: "c-1", conversationStatus: "UNREAD", conversationTitle: "Nike Hoodie", conversationType: "FROM_MEMBERS",
  createdDate: "2026-11-30T09:00:00Z", referenceId: "256000000001", referenceType: "LISTING",
  latestMessage: { senderUsername: sender, recipientUsername: "funkyvault", subject: "Measurements?", messageBody: "What's the length?", createdDate: "2026-11-30T09:00:00Z" },
  ...over,
});

describe("Message API -> buyer questions", () => {
  it("a conversation whose last message is from the buyer needs a reply", () => {
    expect(questionFromConversation(conv("buyer_1"), "funkyvault")).toMatchObject({ messageId: "c-1", senderId: "buyer_1", body: "What's the length?", itemId: "256000000001" });
  });
  it("answered (last message from the seller) or archived ones don't", () => {
    expect(questionFromConversation(conv("FunkyVault"), "funkyvault")).toBeNull();
    expect(questionFromConversation(conv("buyer_1", { conversationStatus: "ARCHIVE" }), "funkyvault")).toBeNull();
  });
  it("asks for member conversations about listings, last 30 days", () => {
    const p = conversationsPath(0, new Date("2026-12-01T00:00:00Z"));
    expect(p).toContain("conversation_type=FROM_MEMBERS");
    expect(p).toContain("reference_type=LISTING");
    expect(decodeURIComponent(p)).toContain("start_time=2026-11-01T00:00:00.000Z");
  });
  it("pages via next and throws on missing permission", async () => {
    const req = vi.fn()
      .mockResolvedValueOnce({ status: 200, data: { conversations: Array.from({ length: 50 }, (_, i) => conv("b", { conversationId: `c${i}` })), next: "x" } })
      .mockResolvedValueOnce({ status: 200, data: { conversations: [conv("b", { conversationId: "last" })] } });
    expect((await fetchUnansweredQuestionsModern("funkyvault", req as never)).questions).toHaveLength(51);
    await expect(fetchUnansweredQuestionsModern("s", (async () => ({ status: 403, data: {} })) as never)).rejects.toMatchObject({ kind: "scope" });
  });
});
