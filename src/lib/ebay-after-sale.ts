// Plan item 20: buyer messages that aren't pre-sale questions ("where's my
// package?", "can you combine shipping?"). Trading GetMemberMessages only
// returns Ask-Seller-Question messages; eBay's Message API (commerce.message,
// already granted with the modern reconnect) returns every member
// conversation. Here: conversations whose latest message is from the buyer
// and that aren't already in the question list. Replies go back into the
// same conversation (Message API sendMessage, conversationId).
import { inventoryRequest } from "@/lib/ebay-inventory";
import type { BuyerQuestion } from "@/lib/ebay-messages";
import { fetchUnansweredQuestionsModern } from "@/lib/ebay-modern/messages";

export type ConversationMessage = BuyerQuestion & { via: "conversation" };

const key = (q: Pick<BuyerQuestion, "itemId" | "senderId">) => `${q.itemId ?? "-"}|${q.senderId.toLowerCase()}`;

/** Conversations waiting on the seller that the question list doesn't already show. */
export function extraConversations(questions: BuyerQuestion[], conversations: BuyerQuestion[]): ConversationMessage[] {
  const have = new Set(questions.map(key));
  const haveIds = new Set(questions.map((q) => q.messageId));
  return conversations.filter((c) => !have.has(key(c)) && !haveIds.has(c.messageId)).map((c) => ({ ...c, via: "conversation" as const }));
}

/** Best-effort: [] when the Message API permission is missing or eBay errors. */
export async function fetchAfterSaleConversations(sellerUsername: string | null, questions: BuyerQuestion[]): Promise<ConversationMessage[]> {
  // Without the seller's eBay username we can't tell who wrote last, so
  // answered conversations would show as waiting (and invite a 2nd reply).
  if (!sellerUsername) return [];
  try {
    const { questions: convs } = await fetchUnansweredQuestionsModern(sellerUsername);
    return extraConversations(questions, convs);
  } catch {
    return [];
  }
}

export function sendMessageBody(conversationId: string, text: string): { conversationId: string; messageText: string } {
  return { conversationId, messageText: text.slice(0, 2000) };
}

/** Reply inside an existing Message API conversation. */
export async function replyInConversation(conversationId: string, text: string, request = inventoryRequest): Promise<{ success: boolean; error?: string }> {
  const { status, data } = await request("POST", "/commerce/message/v1/send_message", sendMessageBody(conversationId, text), { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" });
  if (status >= 200 && status < 300) return { success: true };
  const errs = Array.isArray((data as { errors?: unknown[] })?.errors) ? (data as { errors: Array<{ message?: string; longMessage?: string }> }).errors : [];
  const msg = errs[0]?.longMessage || errs[0]?.message;
  if (status === 403) return { success: false, error: "Replying here needs eBay's messaging permission: Settings → eBay → Reconnect." };
  return { success: false, error: msg || `eBay didn't send the reply (HTTP ${status}).` };
}
