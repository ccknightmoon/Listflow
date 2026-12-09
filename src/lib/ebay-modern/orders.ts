// Modern replacement for the "paid, not shipped yet" read
// (Trading GetSellerTransactions -> Fulfillment API getOrders, REST).
// Scope: sell.fulfillment (already in Listflow's "extended" permissions) or
// sell.fulfillment.readonly. Fulfillment is the replacement eBay's migration
// guide names for paid orders; its fields are stable and fully documented.
import { inventoryRequest } from "@/lib/ebay-inventory";
import type { UnshippedOrder, FetchUnshippedOrdersResult, ShippingAddress } from "@/lib/ebay-ship-orders";
import { ModernApiError } from "./graphql";
import { sortForShipping } from "@/lib/ship-by";

export const ORDERS_PAGE = 200;
const MAX_PAGES = 10;
const SHIP_WINDOW_DAYS = 30;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};

export function unshippedOrdersPath(offset: number, now = new Date()): string {
  const from = new Date(now.getTime() - SHIP_WINDOW_DAYS * 86_400_000).toISOString();
  const filter = `creationdate:[${from}..],orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}`;
  return `/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=${ORDERS_PAGE}&offset=${offset}`;
}

/** One Fulfillment order -> the Ship page's rows (one per line item still to ship). */
export function unshippedFromOrder(order: unknown): UnshippedOrder[] {
  const o = obj(order);
  if (s(o.orderPaymentStatus) !== "PAID") return [];
  const cancel = s(obj(o.cancelStatus).cancelState);
  if (cancel === "CANCELED") return [];
  // A buyer's cancel request still open: keep the row, flagged, so it isn't shipped.
  const cancelRequested = cancel === "IN_PROGRESS";
  const shipTo = obj(obj(arr(o.fulfillmentStartInstructions)[0]?.shippingStep).shipTo);
  const ca = obj(shipTo.contactAddress);
  const address: ShippingAddress | null = s(ca.city) || s(ca.postalCode)
    ? { name: s(shipTo.fullName), street1: s(ca.addressLine1), street2: s(ca.addressLine2), city: s(ca.city), state: s(ca.stateOrProvince), zip: s(ca.postalCode) }
    : null;
  const legacyOrderId = s(o.legacyOrderId);
  const paidAt = s(obj(arr(obj(o.paymentSummary).payments)[0]).paymentDate) || s(o.creationDate);
  return arr(o.lineItems)
    .filter((li) => s(li.lineItemFulfillmentStatus) !== "FULFILLED")
    .map((li) => {
      const qty = n(li.quantity) || 1;
      const lineTotal = n(obj(li.lineItemCost).value);
      const price = qty ? Math.round((lineTotal / qty) * 100) / 100 : lineTotal;
      const listingId = s(li.legacyItemId);
      // Single-line orders: legacyOrderId is "<itemId>-<transactionId>" (what the Ship page's eBay link uses).
      const m = legacyOrderId.match(/^(\d+)-(\d+)$/);
      return {
        listingId,
        transactionId: m && m[1] === listingId ? m[2] : s(li.lineItemId),
        title: s(li.title),
        price,
        qty,
        total: Math.round(lineTotal * 100) / 100,
        paidAt,
        address,
        galleryUrl: s(obj(li.image).imageUrl) || null,
        buyerUserId: s(obj(o.buyer).username) || null,
        orderId: s(o.orderId) || null,
        shipBy: s(obj(li.lineItemFulfillmentInstructions).shipByDate) || null,
        cancelRequested,
      };
    });
}

export async function fetchUnshippedOrdersModern(request = inventoryRequest, now = new Date()): Promise<FetchUnshippedOrdersResult> {
  const items: UnshippedOrder[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { status, data } = await request("GET", unshippedOrdersPath(page * ORDERS_PAGE, now), undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" });
    if (status === 401) throw new ModernApiError("auth", "eBay sign-in expired", status);
    if (status === 403) throw new ModernApiError("scope", "Orders need the sell.fulfillment permission", status);
    if (status >= 400) throw new ModernApiError("http", `Fulfillment getOrders HTTP ${status}`, status);
    const orders = arr(data.orders);
    for (const o of orders) items.push(...unshippedFromOrder(o));
    if (orders.length < ORDERS_PAGE || (page + 1) * ORDERS_PAGE >= n(data.total)) break;
  }
  const seen = new Set<string>();
  const unique = items.filter((i) => {
    const k = `${i.orderId}-${i.listingId}-${i.transactionId}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  return { items: sortForShipping(unique) }; // cancel requests, then earliest ship-by
}
