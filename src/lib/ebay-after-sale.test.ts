import { describe, it, expect } from "vitest";
import { extraConversations, replyInConversation } from "./ebay-after-sale";

const q = (messageId: string, senderId: string, itemId: string | null) => ({ messageId, senderId, itemId, subject: "", body: "b", createdAt: "" });

describe("after-sale buyer messages", () => {
  it("adds only conversations the question list doesn't already show", () => {
    const extra = extraConversations([q("m1", "Ann", "111")], [q("c1", "ann", "111"), q("c2", "Bob", "222"), q("c3", "Cy", null)]);
    expect(extra.map((e) => e.messageId)).toEqual(["c2", "c3"]);
    expect(extra[0].via).toBe("conversation");
  });
  it("replies into the conversation with sendMessage", async () => {
    const calls: unknown[] = [];
    const ok = await replyInConversation("conv-9", "Shipped today!", async (m, p, b) => { calls.push([m, p, b]); return { status: 200, data: {} } as never; });
    expect(ok.success).toBe(true);
    expect(calls[0]).toEqual(["POST", "/commerce/message/v1/send_message", { conversationId: "conv-9", messageText: "Shipped today!" }]);
    const bad = await replyInConversation("conv-9", "x", async () => ({ status: 400, data: { errors: [{ message: "Nope" }] } }) as never);
    expect(bad).toEqual({ success: false, error: "Nope" });
  });
});
