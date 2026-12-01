// Modern replacement for buyer questions
// (Trading GetMemberMessages -> Message API getConversations, REST
// /commerce/message/v1/conversation, scope commerce.message).
// Paired with the reply call: Message API ids are not Trading MessageIDs, so
// mode.ts only switches this on together with AddMemberMessageRTQ ->
// sendMessage (a write, not built yet). Until then this is tested but inert.
import { inventoryRequest } from "@/lib/ebay-inventory";
import type { BuyerQuestion } from "@/lib/ebay-messages";
import { ModernApiError } from "./graphql";

const PAGE = 50; // Message API max per page
const MAX_PAGES = 10;
const WINDOW_DAYS = 30;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const s = (v: unknown) => (typeof v === "string" ? v : "");

export function conversationsPath(offset: number, now = new Date()): string {
  const start = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const q = new URLSearchParams({ conversation_type: "FROM_MEMBERS", reference_type: "LISTING", start_time: start, end_time: now.toISOString(), limit: String(PAGE), offset: String(offset) });
  return `/commerce/message/v1/conversation?${q.toString()}`;
}

/** A conversation needs a reply when its latest message came from the buyer. */
export function questionFromConversation(conv: unknown, sellerUsername: string | null): BuyerQuestion | null {
  const c = obj(conv);
  const m = obj(c.latestMessage);
  const sender = s(m.senderUsername);
  if (!sender || !s(c.conversationId)) return null;
  if (sellerUsername && sender.toLowerCase() === sellerUsername.toLowerCase()) return null; // already answered
  if (s(c.conversationStatus) === "DELETE" || s(c.conversationStatus) === "ARCHIVE") return null;
  return {
    // The conversation id is what sendMessage replies to.
    messageId: s(c.conversationId),
    senderId: sender,
    subject: s(m.subject) || s(c.conversationTitle),
    body: s(m.messageBody),
    createdAt: s(m.createdDate) || s(c.createdDate),
    itemId: s(c.referenceType) === "LISTING" ? s(c.referenceId) || null : null,
    itemTitle: s(c.conversationTitle) || null,
    itemPrice: null,
  };
}

export async function fetchUnansweredQuestionsModern(sellerUsername: string | null, request = inventoryRequest, now = new Date()): Promise<{ questions: BuyerQuestion[] }> {
  const out: BuyerQuestion[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { status, data } = await request("GET", conversationsPath(page * PAGE, now), undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" });
    if (status === 401) throw new ModernApiError("auth", "eBay sign-in expired", status);
    if (status === 403) throw new ModernApiError("scope", "Messages need the commerce.message permission", status);
    if (status >= 400) throw new ModernApiError("http", `Message getConversations HTTP ${status}`, status);
    const convs = Array.isArray(data.conversations) ? data.conversations : [];
    for (const c of convs) {
      const q = questionFromConversation(c, sellerUsername);
      if (q) out.push(q);
    }
    if (convs.length < PAGE || !data.next) break;
  }
  return { questions: out };
}
