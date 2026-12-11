import { describe, it, expect } from "vitest";
import { promotedRoi, type RoiSale } from "./promoted-roi";
import type { LedgerTx } from "./ledger";

const start = Date.parse("2026-09-12T00:00:00Z");
const end = Date.parse("2026-12-11T00:00:00Z");
const tx = (over: Partial<LedgerTx>): LedgerTx => ({ id: Math.random().toString(36), type: "NON_SALE_CHARGE", status: "PAYOUT", date: "2026-12-01T00:00:00Z", orderId: null, payoutId: null, feeType: "AD_FEE", memo: null, amountCents: -300, feeCents: 0, ...over });
const sale = (over: Partial<RoiSale>): RoiSale => ({ orderId: "01-111", listingId: "111", title: "Nike Tee", itemTotal: 30, soldAt: "2026-11-30T00:00:00Z", ...over });

describe("promoted listings ROI", () => {
  it("matches ad fees to their sale and works out the share", () => {
    const r = promotedRoi(
      [tx({ orderId: "01-111", amountCents: -300 }), tx({ refOrderId: "01-222", itemId: "222", amountCents: -500 }), tx({ type: "SALE", feeType: null, orderId: "01-111", amountCents: 2600 })],
      [sale({}), sale({ orderId: "01-222", listingId: "222", title: "Levi's", itemTotal: 25 }), sale({ orderId: "01-333", listingId: "333", itemTotal: 45 })],
      start, end,
    );
    expect(r.adSpend).toBe(8);
    expect(r.adSalesTotal).toBe(55);
    expect(r.adShare).toBe(14.5);
    expect(r.verdict).toBe("high");
    expect(r.sales[0]).toMatchObject({ title: "Levi's", adShare: 20, costly: true });
    expect(r.sales[1]).toMatchObject({ title: "Nike Tee", adShare: 10, costly: false });
    expect(r.salesCount).toBe(3);
    expect(r.adSalesPct).toBe(66.7);
  });
  it("nets refunded ad fees and says so when there are none", () => {
    const r = promotedRoi([tx({ orderId: "01-111", amountCents: -300 }), tx({ orderId: "01-111", amountCents: 300 })], [sale({})], start, end);
    expect(r).toMatchObject({ adSpend: 0, verdict: "none", sales: [] });
  });
  it("a low share reads as ok; an ad fee with no known sale still counts toward spend", () => {
    const r = promotedRoi([tx({ orderId: "01-111", amountCents: -150 }), tx({ orderId: "09-999", amountCents: -100 })], [sale({})], start, end);
    expect(r.adSpend).toBe(2.5);
    expect(r.adShare).toBe(5);
    expect(r.verdict).toBe("ok");
    expect(r.sales.find((s) => s.saleTotal === null)).toBeTruthy();
  });
});
