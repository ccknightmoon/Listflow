// Plan item 28: feedback. eBay's REST Feedback API (commerce/feedback/v1,
// scope commerce.feedback, asked for only via /api/ebay/connect?scopes=feedback):
//   GET  /feedback?user_id=&feedback_type=FEEDBACK_RECEIVED&filter=...  -> feedbackEntries[]
//   POST /respond_to_feedback {feedbackId, recipientUserId, responseText, responseType: REPLY}
//   GET  /awaiting_feedback?filter=userRole:SELLER                       -> lineItems[]
//   POST /feedback {orderLineItemId, listingId, transactionId, commentType: POSITIVE, commentText}
// Sellers can only leave POSITIVE feedback for buyers (eBay rule).
// Pure helpers first (tested), then the eBay calls (server only).
import { inventoryRequest } from "@/lib/ebay-inventory";

export const FEEDBACK_TEXT_MAX = 500;
export const DEFAULT_BUYER_FEEDBACK = "Great buyer, quick payment. Thank you!";
/** Most automatic feedback left in one run (eBay call budget). */
export const AUTO_FEEDBACK_PER_RUN = 40;

export type CommentType = "POSITIVE" | "NEUTRAL" | "NEGATIVE";

export interface ReceivedFeedback {
  feedbackId: string;
  commentType: CommentType;
  text: string;
  buyer: string;
  enteredAt: string | null;
  listingId: string | null;
  listingTitle: string | null;
  replied: boolean;
  automated: boolean;
}

export interface AwaitingItem {
  orderLineItemId: string;
  listingId: string;
  transactionId: string;
  title: string;
}

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

export function parseReceived(data: unknown): ReceivedFeedback[] {
  const entries = Array.isArray(obj(data).feedbackEntries) ? (obj(data).feedbackEntries as unknown[]) : [];
  const out: ReceivedFeedback[] = [];
  for (const e of entries) {
    const o = obj(e);
    const type = str(o.commentType).toUpperCase();
    if (type !== "POSITIVE" && type !== "NEUTRAL" && type !== "NEGATIVE") continue;
    const id = str(o.feedbackId);
    if (!id) continue;
    const line = obj(o.orderLineItemSummary);
    const reply = obj(o.replyComment);
    out.push({
      feedbackId: id,
      commentType: type,
      text: str(obj(o.feedbackComment).commentText),
      buyer: str(obj(o.providerUserDetail).userId),
      enteredAt: str(o.feedbackEnteredDate) || null,
      listingId: str(line.listingId) || null,
      listingTitle: str(line.listingTitle) || null,
      replied: !!str(reply.commentText),
      automated: o.automatedFeedback === true,
    });
  }
  return out;
}

/** Neutral/negative feedback that still needs a reply (automated feedback can't be replied to). */
export function needsReply(list: ReceivedFeedback[]): ReceivedFeedback[] {
  return list.filter((f) => f.commentType !== "POSITIVE" && !f.replied && !f.automated);
}

export function parseAwaiting(data: unknown): AwaitingItem[] {
  const items = Array.isArray(obj(data).lineItems) ? (obj(data).lineItems as unknown[]) : [];
  const out: AwaitingItem[] = [];
  for (const it of items) {
    const o = obj(it);
    const listingId = str(o.listingId);
    const transactionId = str(o.transactionId);
    const orderLineItemId = str(o.orderLineItemId) || (listingId && transactionId ? `${listingId}-${transactionId}` : "");
    if (!orderLineItemId || !listingId) continue;
    out.push({ orderLineItemId, listingId, transactionId, title: str(o.listingTitle) });
  }
  return out;
}

/**
 * A calm, factual reply draft. Public replies are read by future buyers,
 * so: thank them, state what was offered, no blame, nothing personal.
 */
export function replyDraft(f: Pick<ReceivedFeedback, "commentType" | "text">): string {
  const t = f.text.toLowerCase();
  let middle = "I'm sorry this wasn't a great experience.";
  if (/ship|late|slow|arriv|deliver|package|box/.test(t)) middle = "I'm sorry about the shipping. Items ship within my stated handling time with tracking, and I'm always glad to help if a package is delayed.";
  else if (/size|fit|small|large|big/.test(t)) middle = "I'm sorry about the fit. Every listing includes measured photos, and I'm happy to help with a return.";
  else if (/stain|hole|flaw|damage|condition|dirty|smell/.test(t)) middle = "I'm sorry about the condition. I list every flaw I find with photos, and I'm happy to make it right.";
  else if (/describ|not as|wrong|differ|fake/.test(t)) middle = "I'm sorry it wasn't what you expected. I always want listings to be accurate and I'm happy to make it right.";
  return `Thank you for your feedback. ${middle} Please message me any time.`.slice(0, FEEDBACK_TEXT_MAX);
}

export function cleanFeedbackText(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const t = text.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
  if (!t || t.length > FEEDBACK_TEXT_MAX) return null;
  return t;
}

export function leaveFeedbackBody(item: AwaitingItem, text: string) {
  return { orderLineItemId: item.orderLineItemId, listingId: item.listingId, transactionId: item.transactionId, commentType: "POSITIVE" as const, commentText: text.slice(0, FEEDBACK_TEXT_MAX) };
}

function ebayError(status: number, data: Obj): string {
  const errs = Array.isArray(data?.errors) ? (data.errors as Array<{ message?: string; longMessage?: string }>) : [];
  if (status === 401 || status === 403) return "NEEDS_PERMISSION";
  return errs[0]?.longMessage || errs[0]?.message || `eBay error (HTTP ${status}).`;
}

// ---- eBay calls (inside ebayContext.run) ----

export async function fetchReceivedFeedback(sellerUserId: string, request = inventoryRequest): Promise<ReceivedFeedback[]> {
  const q = new URLSearchParams({ user_id: sellerUserId, feedback_type: "FEEDBACK_RECEIVED", filter: "period:90", sort: "TIME", limit: "200" });
  const { status, data } = await request("GET", `/commerce/feedback/v1/feedback?${q}`);
  if (status < 200 || status >= 300) throw new Error(ebayError(status, data));
  return parseReceived(data);
}

export async function replyToFeedback(feedbackId: string, buyer: string, text: string, request = inventoryRequest): Promise<{ success: boolean; error?: string }> {
  const { status, data } = await request("POST", "/commerce/feedback/v1/respond_to_feedback", { feedbackId, recipientUserId: buyer, responseText: text.slice(0, FEEDBACK_TEXT_MAX), responseType: "REPLY" });
  if (status >= 200 && status < 300) return { success: true };
  const err = ebayError(status, data);
  return { success: false, error: err === "NEEDS_PERMISSION" ? (status === 403 ? "eBay doesn't allow a reply to this feedback." : "Feedback tools need eBay's permission first.") : err };
}

export async function fetchAwaitingFeedback(request = inventoryRequest): Promise<AwaitingItem[]> {
  const q = new URLSearchParams({ filter: "userRole:SELLER", sort: "END_TIME_DESC", limit: "200" });
  const { status, data } = await request("GET", `/commerce/feedback/v1/awaiting_feedback?${q}`);
  if (status < 200 || status >= 300) throw new Error(ebayError(status, data));
  return parseAwaiting(data);
}

export async function leavePositiveFeedback(item: AwaitingItem, text: string, request = inventoryRequest): Promise<{ success: boolean; error?: string; already?: boolean }> {
  const { status, data } = await request("POST", "/commerce/feedback/v1/feedback", leaveFeedbackBody(item, text));
  if (status >= 200 && status < 300) return { success: true };
  if (status === 409) return { success: true, already: true }; // already left / not eligible any more
  const err = ebayError(status, data);
  return { success: false, error: err === "NEEDS_PERMISSION" ? "Feedback tools need eBay's permission first." : err };
}
