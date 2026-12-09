import { describe, it, expect, vi } from "vitest";
import { unshippedFromOrder, fetchUnshippedOrdersModern, unshippedOrdersPath, ORDERS_PAGE } from "./orders";

const order = (over: Record<string, unknown> = {}) => ({
  orderId: "12-34567-89012",
  legacyOrderId: "256000000001-2765432109",
  creationDate: "2026-11-28T10:00:00.000Z",
  orderPaymentStatus: "PAID",
  orderFulfillmentStatus: "NOT_STARTED",
  cancelStatus: { cancelState: "NONE_REQUESTED" },
  buyer: { username: "buyer_1" },
  paymentSummary: { payments: [{ paymentDate: "2026-11-28T10:05:00.000Z" }] },
  fulfillmentStartInstructions: [{ shippingStep: { shipTo: { fullName: "Pat Buyer", contactAddress: { addressLine1: "1 Main St", city: "Miami", stateOrProvince: "FL", postalCode: "33125", countryCode: "US" } } } }],
  lineItems: [{ lineItemId: "10000001", legacyItemId: "256000000001", title: "Nike Hoodie", quantity: 1, lineItemCost: { value: "34.99" }, lineItemFulfillmentStatus: "NOT_STARTED" }],
  ...over,
});

describe("Fulfillment getOrders -> Ship rows", () => {
  it("maps a paid, unshipped order like GetSellerTransactions did", () => {
    expect(unshippedFromOrder(order())).toEqual([{
      listingId: "256000000001", transactionId: "2765432109", title: "Nike Hoodie", price: 34.99, qty: 1, total: 34.99,
      paidAt: "2026-11-28T10:05:00.000Z", address: { name: "Pat Buyer", street1: "1 Main St", street2: "", city: "Miami", state: "FL", zip: "33125" },
      galleryUrl: null, buyerUserId: "buyer_1", orderId: "12-34567-89012", shipBy: null, cancelRequested: false,
    }]);
  });
  it("keeps an open cancel request (flagged, so it isn't shipped) and reads the ship-by date", () => {
    const [r] = unshippedFromOrder(order({
      cancelStatus: { cancelState: "IN_PROGRESS" },
      lineItems: [{ legacyItemId: "256000000001", lineItemId: "9", quantity: 1, lineItemCost: { value: "10.00" }, lineItemFulfillmentInstructions: { shipByDate: "2026-12-01T04:59:59.000Z" } }],
    }));
    expect(r).toMatchObject({ cancelRequested: true, shipBy: "2026-12-01T04:59:59.000Z" });
  });
  it("skips unpaid, cancelled and already-shipped lines", () => {
    expect(unshippedFromOrder(order({ orderPaymentStatus: "PENDING" }))).toEqual([]);
    expect(unshippedFromOrder(order({ cancelStatus: { cancelState: "CANCELED" } }))).toEqual([]);
    expect(unshippedFromOrder(order({ lineItems: [{ legacyItemId: "1", lineItemFulfillmentStatus: "FULFILLED" }] }))).toEqual([]);
  });
  it("multi-quantity price is per unit", () => {
    const [r] = unshippedFromOrder(order({ lineItems: [{ legacyItemId: "256000000001", lineItemId: "9", quantity: 2, lineItemCost: { value: "40.00" } }] }));
    expect(r).toMatchObject({ price: 20, qty: 2, total: 40 });
  });
  it("asks only for not-yet-shipped orders from the last 30 days, and pages", async () => {
    const p = decodeURIComponent(unshippedOrdersPath(0, new Date("2026-12-01T00:00:00Z")));
    expect(p).toContain("orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}");
    expect(p).toContain("creationdate:[2026-11-01T00:00:00.000Z..]");
    const many = Array.from({ length: ORDERS_PAGE }, (_, i) => order({ orderId: `o${i}`, legacyOrderId: `${i}-1`, lineItems: [{ legacyItemId: String(i), lineItemId: String(i), quantity: 1, lineItemCost: { value: "1" } }] }));
    const req = vi.fn()
      .mockResolvedValueOnce({ status: 200, data: { total: ORDERS_PAGE + 1, orders: many } })
      .mockResolvedValueOnce({ status: 200, data: { total: ORDERS_PAGE + 1, orders: [order()] } });
    const r = await fetchUnshippedOrdersModern(req as never);
    expect(r.items).toHaveLength(ORDERS_PAGE + 1);
    expect(req).toHaveBeenCalledTimes(2);
  });
  it("throws on missing permission so the legacy call is used", async () => {
    await expect(fetchUnshippedOrdersModern((async () => ({ status: 403, data: {} })) as never)).rejects.toMatchObject({ kind: "scope" });
  });
});
