import { describe, it, expect } from "vitest";
import { guessCarrier, normalizeTracking, validTracking, shippingFulfillmentBody, parseTrackingCsv } from "./ship-tracking";

describe("tracking upload", () => {
  it("guesses common carriers", () => {
    expect(guessCarrier("9400 1118 9922 3333 4444 55")).toBe("USPS");
    expect(guessCarrier("1Z999AA10123456784")).toBe("UPS");
    expect(guessCarrier("123456789012")).toBe("FedEx");
    expect(guessCarrier("abc")).toBeNull();
  });
  it("drops the 420+ZIP prefix from a USPS barcode scan", () => {
    expect(normalizeTracking("42033125 9400111899223333444455")).toBe("9400111899223333444455");
    expect(validTracking("12")).toBe(false);
  });
  it("builds a shipping fulfillment for this item's lines only", () => {
    const order = { lineItems: [
      { lineItemId: "L1", legacyItemId: "256000000001", quantity: 1 },
      { lineItemId: "L2", legacyItemId: "256000000002", quantity: 2 },
      { lineItemId: "L3", legacyItemId: "256000000001", quantity: 1, lineItemFulfillmentStatus: "FULFILLED" },
    ] };
    expect(shippingFulfillmentBody(order, "256000000001", "9400 1118 9922 3333 4444 55", "USPS", new Date("2026-12-09T20:00:00Z"))).toEqual({
      lineItems: [{ lineItemId: "L1", quantity: 1 }], shippedDate: "2026-12-09T20:00:00.000Z", shippingCarrierCode: "USPS", trackingNumber: "9400111899223333444455",
    });
    expect(shippingFulfillmentBody(order, "999", "1Z999AA10123456784", "UPS")).toBeNull();
  });
  it("reads a label site's CSV by its column names", () => {
    const csv = 'Created Date,Recipient,Order ID,Carrier,Tracking Number\n2026-12-09,"Pat, Buyer",12-34567-89012,USPS,9400111899223333444455\n2026-12-09,Sam,,UPS,\n';
    expect(parseTrackingCsv(csv)).toEqual([{ orderRef: "12-34567-89012", tracking: "9400111899223333444455", carrier: "USPS" }]);
  });
});
