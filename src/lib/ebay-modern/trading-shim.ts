// One switch point for the small Trading calls: when a call is switched to
// modern (mode.ts), tradingRequest() sends it here instead of eBay's XML
// endpoint. Each handler reads the few fields Listflow's own request XML
// carries, calls the modern API, and answers with a Trading-shaped XML body
// (<Ack>, <Errors>, the same data tags), so the ~25 existing callers and
// their parsers stay exactly as they are.
//
//   GetSellerTransactions -> Fulfillment getOrders (lastmodifieddate = ModTime window)
//   GetSellerEvents       -> Listing sellerListingSearch (modifiedAtRange)
//   GetUser               -> Identity getUser (apiz.ebay.com)
//   GetStore              -> Stores getStoreCategories
//   EndItem / RelistFixedPriceItem / simple ReviseFixedPriceItem -> Listing endListing / relistListing / updateListing
//   AddMemberMessageRTQ   -> Message sendMessage (paired with GetMemberMessages)
//
// Reads fall back to the real Trading call on any error (fallback.ts);
// writes never do. A request this shim doesn't fully understand (e.g. a
// Revise with fields it can't map) is refused rather than half-sent.
import { ebayHttps } from "@/lib/ebay-app-token";
import { getAccessToken } from "@/lib/ebay-oauth";
import { ebayGraphql, ModernApiError } from "./graphql";
import { listOf, summarizeListing, LISTING_SEARCH_PAGE, LISTING_SEARCH_MAX_PAGES } from "./listings";
import { endListingModern, relistListingModern, reviseFieldsModern } from "./listing-writes";
import type { TradingCallName } from "./mode";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const s = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const n = (v: unknown) => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unesc = (v: string) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (t: string, v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "" : `<${t}>${esc(String(v))}</${t}>`);
export const reqTag = (xml: string, t: string) => unesc(xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1]?.trim() ?? "");

export interface RestDeps {
  /** GET/POST to an eBay REST host with the seller's token. */
  rest: (method: string, host: string, path: string, body?: object) => Promise<{ status: number; data: Obj }>;
  gql: typeof ebayGraphql;
}

async function defaultRest(method: string, host: string, path: string, body?: object): Promise<{ status: number; data: Obj }> {
  const token = await getAccessToken();
  const payload = body ? JSON.stringify(body) : undefined;
  const { status, body: raw } = await ebayHttps(
    {
      hostname: host,
      path,
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
      },
    },
    payload,
    20_000,
  );
  let data: Obj = {};
  try {
    data = raw ? obj(JSON.parse(raw)) : {};
  } catch {
    throw new ModernApiError("http", `eBay returned non-JSON (HTTP ${status})`, status);
  }
  return { status, data };
}

export const DEFAULT_DEPS: RestDeps = { rest: defaultRest, gql: ebayGraphql };

function restError(status: number, what: string, scope: string): ModernApiError {
  if (status === 401) return new ModernApiError("auth", "eBay sign-in expired", status);
  if (status === 403) return new ModernApiError("scope", `${what} needs the ${scope} permission`, status);
  if (status === 429) return new ModernApiError("rate", `${what}: too many calls`, status);
  return new ModernApiError("http", `${what} HTTP ${status}`, status);
}

const okBody = (call: string, inner: string) => `<?xml version="1.0" encoding="UTF-8"?><${call}Response xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack>${inner}</${call}Response>`;
const failBody = (call: string, message: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><${call}Response xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Failure</Ack><Errors><ShortMessage>${esc(message.slice(0, 200))}</ShortMessage><LongMessage>${esc(message)}</LongMessage><ErrorCode>MODERN</ErrorCode><SeverityCode>Error</SeverityCode></Errors></${call}Response>`;

// ---------------- GetSellerTransactions -> Fulfillment getOrders ----------------

export function ordersByModTimePath(from: string, to: string, offset: number, limit = 200): string {
  const filter = `lastmodifieddate:[${from}..${to}]`;
  return `/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=${limit}&offset=${offset}`;
}

const CANCEL_TO_TRADING: Record<string, string> = { CANCELED: "CancelComplete", IN_PROGRESS: "CancelPending", NONE_REQUESTED: "NotApplicable" };

/** One Fulfillment order -> GetSellerTransactions <Transaction> blocks (one per line item). */
export function compatTransactionsFromOrder(order: unknown): string[] {
  const o = obj(order);
  const orderId = s(o.orderId);
  const legacyOrderId = s(o.legacyOrderId);
  const paid = s(o.orderPaymentStatus) === "PAID" || s(o.orderPaymentStatus) === "PARTIALLY_REFUNDED" || s(o.orderPaymentStatus) === "FULLY_REFUNDED";
  const paidAt = s(obj(arr(obj(o.paymentSummary).payments)[0]).paymentDate) || (paid ? s(o.creationDate) : "");
  const cancel = CANCEL_TO_TRADING[s(obj(o.cancelStatus).cancelState)] ?? "";
  const lines = arr(o.lineItems);
  return lines.map((li) => {
    const qty = n(li.quantity) || 1;
    const lineTotal = n(obj(li.lineItemCost).value);
    const price = Math.round((lineTotal / qty) * 100) / 100;
    const itemId = s(li.legacyItemId);
    // Trading's TransactionID only survives in legacyOrderId ("<item>-<txn>") for one-line orders;
    // otherwise the line item id stands in (the parity check reports any key that differs).
    const m = legacyOrderId.match(/^(\d+)-(\d+)$/);
    const txId = m && m[1] === itemId ? m[2] : s(li.lineItemId);
    const shipping = n(obj(obj(li.deliveryCost).shippingCost).value);
    const tax = arr(li.ebayCollectAndRemitTaxes).reduce((t, x) => t + n(obj(x.amount).value), 0);
    return (
      `<Transaction>` +
      `<Item>${tag("ItemID", itemId)}${tag("Title", s(li.title))}${tag("SKU", s(li.sku))}</Item>` +
      tag("TransactionID", txId) +
      tag("CreatedDate", s(o.creationDate)) +
      tag("TransactionPrice", price.toFixed(2)) +
      tag("QuantityPurchased", qty) +
      tag("PaidTime", paid ? paidAt : "") +
      `<Status>${tag("CheckoutStatus", paid ? "CheckoutComplete" : "CheckoutIncomplete")}${tag("CompleteStatus", paid ? "Complete" : "Incomplete")}</Status>` +
      `<ContainingOrder>${tag("OrderID", orderId)}${tag("CancelStatus", cancel)}</ContainingOrder>` +
      tag("ExtendedOrderID", orderId) +
      tag("OrderLineItemID", s(li.lineItemId)) +
      tag("ActualShippingCost", shipping ? shipping.toFixed(2) : "") +
      (tax ? `<Taxes>${tag("TotalTaxAmount", tax.toFixed(2))}</Taxes>` : "") +
      tag("ShippedTime", s(li.lineItemFulfillmentStatus) === "FULFILLED" ? s(o.lastModifiedDate) : "") +
      `</Transaction>`
    );
  });
}

async function getSellerTransactions(xml: string, d: RestDeps): Promise<string> {
  const from = reqTag(xml, "ModTimeFrom");
  const to = reqTag(xml, "ModTimeTo");
  const page = parseInt(reqTag(xml, "PageNumber") || "1", 10) || 1;
  if (!from || !to) throw new ModernApiError("business", "GetSellerTransactions without a ModTime window isn't supported in modern mode");
  // Everything comes back on page 1 (Fulfillment pages are walked here); later pages are empty.
  const blocks: string[] = [];
  if (page === 1) {
    for (let p = 0; p < 10; p++) {
      const { status, data } = await d.rest("GET", "api.ebay.com", ordersByModTimePath(from, to, p * 200));
      if (status >= 400) throw restError(status, "Fulfillment getOrders", "sell.fulfillment");
      const orders = arr(data.orders);
      for (const o of orders) blocks.push(...compatTransactionsFromOrder(o));
      if (orders.length < 200 || (p + 1) * 200 >= n(data.total)) break;
    }
  }
  return okBody("GetSellerTransactions", `<PaginationResult><TotalNumberOfPages>1</TotalNumberOfPages><TotalNumberOfEntries>${blocks.length}</TotalNumberOfEntries></PaginationResult><TransactionArray>${blocks.join("")}</TransactionArray>`);
}

// ---------------- GetSellerEvents -> sellerListingSearch(modifiedAtRange) ----------------

const SEARCH_BY_MODIFIED = `query SellerListingSearch($input: SellerActiveListingSearchInput!) {
  sellerListingSearch(input: $input) {
    total
    activeListings { listingId sellerProduct { title } items { itemTerms { availability { quantityAvailable quantitySold } } } listingTerms { lifecycleTerms { startAt listingStatus } } }
    endedListings { listingId sellerProduct { title } items { itemTerms { availability { quantityAvailable quantitySold } } } listingTerms { lifecycleTerms { startAt listingStatus } } }
  }
}`;

export function compatEventItem(raw: unknown, bucket: "active" | "ended"): string {
  const l = summarizeListing(raw);
  if (!l) return "";
  const status = bucket === "active" ? "Active" : (l.quantitySold ?? 0) > 0 ? "Completed" : "Ended";
  return `<Item>${tag("ItemID", l.listingId)}${tag("Title", l.title)}<SellingStatus>${tag("ListingStatus", status)}${tag("QuantitySold", l.quantitySold ?? 0)}</SellingStatus><ListingDetails>${tag("StartTime", l.startTime)}</ListingDetails></Item>`;
}

async function getSellerEvents(xml: string, d: RestDeps): Promise<string> {
  const from = reqTag(xml, "ModTimeFrom");
  const to = reqTag(xml, "ModTimeTo");
  if (!from || !to) throw new ModernApiError("business", "GetSellerEvents needs a ModTime window");
  const items: string[] = [];
  for (let page = 0; page < LISTING_SEARCH_MAX_PAGES; page++) {
    const data = await d.gql<{ sellerListingSearch?: Obj }>(SEARCH_BY_MODIFIED, {
      input: { filter: { modifiedAtRange: { from, to } }, pagination: { limit: LISTING_SEARCH_PAGE, offset: page * LISTING_SEARCH_PAGE } },
    });
    const out = obj(data.sellerListingSearch);
    const active = listOf(out.activeListings);
    const ended = listOf(out.endedListings);
    for (const r of active) items.push(compatEventItem(r, "active"));
    for (const r of ended) items.push(compatEventItem(r, "ended"));
    if (active.length < LISTING_SEARCH_PAGE && ended.length < LISTING_SEARCH_PAGE) break;
  }
  return okBody("GetSellerEvents", `<ItemArray>${items.join("")}</ItemArray>`);
}

// ---------------- GetUser -> Identity getUser ----------------

async function getUser(_xml: string, d: RestDeps): Promise<string> {
  const { status, data } = await d.rest("GET", "apiz.ebay.com", "/commerce/identity/v1/user/");
  if (status >= 400) throw restError(status, "Identity getUser", "commerce.identity.readonly");
  const username = s(data.username);
  if (!username) throw new ModernApiError("schema", "Identity getUser returned no username");
  // The Identity API has no EIAS token; storeEbayIdentity() keeps the saved one.
  return okBody("GetUser", `<User>${tag("UserID", username)}</User>`);
}

// ---------------- GetStore -> Stores getStoreCategories ----------------

function compatCategory(c: Obj): string {
  const kids = arr(c.childrenCategories ?? c.childCategories ?? c.children);
  return `<CustomCategory>${tag("CategoryID", s(c.categoryId))}${tag("Name", s(c.categoryName ?? c.name))}${kids.map(compatCategory).join("")}</CustomCategory>`;
}

export function compatStoreXml(data: Obj): string {
  const cats = arr(data.storeCategories ?? data.categories);
  return `<Store><CustomCategories>${cats.map(compatCategory).join("")}</CustomCategories></Store>`;
}

async function getStore(_xml: string, d: RestDeps): Promise<string> {
  const { status, data } = await d.rest("GET", "api.ebay.com", "/sell/stores/v1/store/categories");
  if (status >= 400) throw restError(status, "Stores getStoreCategories", "sell.stores.readonly");
  return okBody("GetStore", compatStoreXml(data));
}

// ---------------- writes ----------------

const ITEM_ID = /^\d{6,15}$/;

/** Price / quantity / store-shelf revises only. Anything else in <Item> is refused, never half-sent. */
export function parseSimpleRevise(xml: string): { itemId: string; price?: number; quantity?: number; storeCategoryId?: string } {
  const item = xml.match(/<Item>([\s\S]*)<\/Item>/)?.[1] ?? "";
  const itemId = reqTag(item, "ItemID");
  if (!ITEM_ID.test(itemId)) throw new ModernApiError("business", "Revise without a valid item number");
  const rest = item
    .replace(/<ItemID>[\s\S]*?<\/ItemID>/, "")
    .replace(/<StartPrice[^>]*>[\s\S]*?<\/StartPrice>/, "")
    .replace(/<Quantity>[\s\S]*?<\/Quantity>/, "")
    .replace(/<Storefront>\s*<StoreCategoryID>\d+<\/StoreCategoryID>\s*<\/Storefront>/, "")
    .trim();
  if (rest) throw new ModernApiError("business", "This revise has fields the modern switch can't send through this path");
  const price = reqTag(item, "StartPrice");
  const qty = reqTag(item, "Quantity");
  const store = item.match(/<StoreCategoryID>(\d+)<\/StoreCategoryID>/)?.[1];
  return { itemId, ...(price ? { price: Number(price) } : {}), ...(qty ? { quantity: parseInt(qty, 10) } : {}), ...(store ? { storeCategoryId: store } : {}) };
}

async function reviseSimple(xml: string, d: RestDeps): Promise<string> {
  const r = parseSimpleRevise(xml);
  const res = await reviseFieldsModern(r.itemId, { price: r.price, quantity: r.quantity, storeCategoryId: r.storeCategoryId }, d.gql);
  return res.success ? okBody("ReviseFixedPriceItem", tag("ItemID", r.itemId)) : failBody("ReviseFixedPriceItem", res.error ?? "eBay update failed");
}

async function endItem(xml: string, d: RestDeps): Promise<string> {
  const id = reqTag(xml, "ItemID");
  if (!ITEM_ID.test(id)) throw new ModernApiError("business", "EndItem without a valid item number");
  const r = await endListingModern(id, d.gql);
  return r.success ? okBody("EndItem", tag("EndTime", new Date().toISOString())) : failBody("EndItem", r.error ?? "eBay couldn't end the listing");
}

async function relist(xml: string, d: RestDeps): Promise<string> {
  const id = reqTag(xml, "ItemID");
  if (!ITEM_ID.test(id)) throw new ModernApiError("business", "Relist without a valid item number");
  const r = await relistListingModern(id, d.gql);
  return r.success && r.newItemId ? okBody("RelistFixedPriceItem", tag("ItemID", r.newItemId)) : failBody("RelistFixedPriceItem", r.error ?? "eBay didn't return the relisted item number");
}

/** Buyer-question reply. ParentMessageID is the Message API conversation id (the paired read returns those). */
async function replyToQuestion(xml: string, d: RestDeps): Promise<string> {
  const conversationId = reqTag(xml, "ParentMessageID");
  const text = reqTag(xml, "Body");
  if (!conversationId || !text) throw new ModernApiError("business", "Reply needs a conversation and a message");
  const itemId = reqTag(xml, "ItemID");
  const body: Obj = { conversationId, messageText: text.slice(0, 2000) };
  if (ITEM_ID.test(itemId)) body.reference = { referenceId: itemId, referenceType: "LISTING" };
  const { status, data } = await d.rest("POST", "api.ebay.com", "/commerce/message/v1/send_message", body);
  if (status >= 400) {
    const msg = arr(data.errors).map((e) => s(e.longMessage) || s(e.message)).filter(Boolean).join("; ");
    return failBody("AddMemberMessageRTQ", msg || restError(status, "Message sendMessage", "commerce.message").message);
  }
  return okBody("AddMemberMessageRTQ", "");
}

const HANDLERS: Partial<Record<TradingCallName, (xml: string, d: RestDeps) => Promise<string>>> = {
  GetSellerTransactions: getSellerTransactions,
  GetSellerEvents: getSellerEvents,
  GetUser: getUser,
  GetStore: getStore,
  ReviseFixedPriceItem: reviseSimple,
  EndItem: endItem,
  RelistFixedPriceItem: relist,
  AddMemberMessageRTQ: replyToQuestion,
};

export function shimHandles(call: string): call is TradingCallName {
  return call in HANDLERS;
}

/** Trading-shaped answer from the modern API. Throws on a failed READ (so the caller can fall back). */
export async function modernTradingCall(call: TradingCallName, xml: string, deps: RestDeps = DEFAULT_DEPS): Promise<{ status: number; body: string }> {
  const h = HANDLERS[call];
  if (!h) throw new ModernApiError("business", `${call} has no modern version`);
  return { status: 200, body: await h(xml, deps) };
}
