// Plan item 28: feedback. eBay's REST Feedback API (commerce/feedback/v1,
// scope commerce.feedback, asked for only via /api/ebay/connect?scopes=feedback):
//   GET  /feedback?user_id=&feedback_type=FEEDBACK_RECEIVED&filter=...  -> feedbackEntries[]
//   POST /respond_to_feedback {feedbackId, recipientUserId, responseText, responseType: REPLY}
//   GET  /awaiting_feedback?filter=userRole:SELLER                       -> lineItems[]
//   POST /feedback {orderLineItemId, listingId, transactionId, commentType: POSITIVE, commentText}
// Sellers can only leave POSITIVE feedback for buyers (eBay rule).
// Without that permission, reviews are still read and answered with the base
// eBay access every seller already gave: Trading GetFeedback /
// RespondToFeedback (eBay switches those off June 30, 2027). Leaving feedback
// for buyers needs the permission.
// Pure helpers first (tested), then the eBay calls (server only).
import { inventoryRequest, tradingRequest } from "@/lib/ebay-inventory";
import { decodeEntities } from "@/lib/html-entities";
import { FEEDBACK_MAX, isAutomatedText } from "@/lib/review-replies";

export const FEEDBACK_TEXT_MAX = FEEDBACK_MAX;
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
  /** The seller's posted reply, if any. */
  reply: string | null;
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
      reply: str(reply.commentText) || null,
      automated: o.automatedFeedback === true || isAutomatedText(str(obj(o.feedbackComment).commentText)),
    });
  }
  return out;
}

/** One tag's text; exact tag name (ItemID never matches ItemIDs), CDATA and entities undone. */
function tagText(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return decodeEntities((m?.[1] ?? "").replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")).trim();
}

/** Trading GetFeedback (ReturnAll) -> the same shape as the REST API. */
export function parseTradingFeedback(xml: string): ReceivedFeedback[] {
  const out: ReceivedFeedback[] = [];
  for (const [, d] of xml.matchAll(/<FeedbackDetail>([\s\S]*?)<\/FeedbackDetail>/g)) {
    // "Withdrawn" and "IndependentlyWithdrawn" don't count any more: left out.
    const type = tagText(d, "CommentType").toUpperCase();
    const id = tagText(d, "FeedbackID");
    if (!id || (type !== "POSITIVE" && type !== "NEUTRAL" && type !== "NEGATIVE")) continue;
    if (tagText(d, "Role").toLowerCase() === "buyer") continue; // left for them as a buyer
    const text = tagText(d, "CommentText");
    const reply = tagText(d, "FeedbackResponse");
    out.push({
      feedbackId: id,
      commentType: type,
      text,
      buyer: tagText(d, "CommentingUser"),
      enteredAt: tagText(d, "CommentTime") || null,
      listingId: tagText(d, "ItemID") || null,
      listingTitle: tagText(d, "ItemTitle") || null,
      replied: !!reply,
      reply: reply || null,
      automated: isAutomatedText(text),
    });
  }
  return out;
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

const xmlEsc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tradingOk = (body: string) => /<Ack>(Success|Warning)<\/Ack>/.test(body);

/** Newest 200 reviews as a seller, with the base eBay access. */
export async function fetchReceivedTrading(request = tradingRequest): Promise<ReceivedFeedback[]> {
  const { body } = await request("GetFeedback", `<?xml version="1.0" encoding="utf-8"?><GetFeedbackRequest xmlns="urn:ebay:apis:eBLBaseComponents"><FeedbackType>FeedbackReceivedAsSeller</FeedbackType><Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>1</PageNumber></Pagination><DetailLevel>ReturnAll</DetailLevel></GetFeedbackRequest>`);
  if (!tradingOk(body)) throw new Error(tagText(body, "LongMessage") || tagText(body, "ShortMessage") || "eBay didn't return reviews.");
  return parseTradingFeedback(body);
}

/** Reviews the seller received: the new API when it's allowed, else the base access. */
export async function fetchReviews(sellerUserId: string | null, permitted: boolean, deps = { rest: fetchReceivedFeedback, trading: fetchReceivedTrading }): Promise<ReceivedFeedback[]> {
  const list = permitted && sellerUserId ? await deps.rest(sellerUserId).catch(() => deps.trading()) : await deps.trading();
  return [...list].sort((a, b) => (Date.parse(b.enteredAt ?? "") || 0) - (Date.parse(a.enteredAt ?? "") || 0));
}

/** One public reply. Never retried through the other API: eBay keeps the first one for good. */
export async function replyToFeedback(feedbackId: string, buyer: string, text: string, permitted: boolean, request = inventoryRequest, trading = tradingRequest): Promise<{ success: boolean; error?: string }> {
  const body = text.slice(0, FEEDBACK_TEXT_MAX);
  if (!permitted) {
    const r = await trading("RespondToFeedback", `<?xml version="1.0" encoding="utf-8"?><RespondToFeedbackRequest xmlns="urn:ebay:apis:eBLBaseComponents"><FeedbackID>${xmlEsc(feedbackId)}</FeedbackID><TargetUserID>${xmlEsc(buyer)}</TargetUserID><ResponseType>Reply</ResponseType><ResponseText>${xmlEsc(body)}</ResponseText></RespondToFeedbackRequest>`);
    if (tradingOk(r.body)) return { success: true };
    return { success: false, error: tagText(r.body, "LongMessage") || tagText(r.body, "ShortMessage") || "eBay didn't take the reply." };
  }
  const { status, data } = await request("POST", "/commerce/feedback/v1/respond_to_feedback", { feedbackId, recipientUserId: buyer, responseText: body, responseType: "REPLY" });
  if (status >= 200 && status < 300) return { success: true };
  const err = ebayError(status, data);
  return { success: false, error: err === "NEEDS_PERMISSION" ? "eBay doesn't allow a reply to this review." : err };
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
