import { describe, expect, it } from "vitest";
import { buildTaxCsv, csvCell, periodFor } from "./tax-export";
import type { LedgerTx } from "./ledger";

const tx = (o: Partial<LedgerTx>): LedgerTx => ({ id: Math.random().toString(), type: "SALE", status: "PAYOUT", date: "2026-03-10T00:00:00Z", orderId: "o1", payoutId: null, feeType: null, memo: null, amountCents: 0, feeCents: 0, ...o });

describe("tax export", () => {
  it("periods", () => {
    expect(periodFor(2026)).toMatchObject({ start: Date.UTC(2026, 0, 1), end: Date.UTC(2027, 0, 1), label: "2026" });
    expect(periodFor(2026, 2)).toMatchObject({ start: Date.UTC(2026, 3, 1), end: Date.UTC(2026, 6, 1), label: "2026 Q2" });
  });
  it("summary ties to the ledger and subtracts COGS", () => {
    const ledger = [
      tx({ amountCents: 8640, feeCents: 1360 }), // $100 sale, $13.60 fee
      tx({ type: "SHIPPING_LABEL", amountCents: -500 }),
      tx({ type: "NON_SALE_CHARGE", feeType: "AD_FEE", amountCents: -300 }),
      tx({ type: "REFUND", amountCents: -1000 }),
      tx({ type: "PAYOUT", amountCents: -5000 }), // movement, not income
      tx({ date: "2025-12-31T23:00:00Z", amountCents: 9999 }), // other year
    ];
    const { csv, summary } = buildTaxCsv({ period: periodFor(2026), ledger, sold: [
      { listingId: "1", title: "Tee", soldAt: "2026-03-10T00:00:00Z", cost: 4 },
      { listingId: "2", title: "Hat", soldAt: "2026-03-11T00:00:00Z", cost: null },
      { listingId: "3", title: "Old", soldAt: "2025-06-01T00:00:00Z", cost: 9 },
    ] });
    expect(summary).toMatchObject({ grossSales: 100, ebayFees: -13.6, shippingLabels: -5, adFees: -3, refunds: -10, netFromEbay: 68.4, cogs: 4, profit: 64.4, itemsSold: 2, itemsMissingCost: 1 });
    expect(csv).toContain("Net from eBay,68.40");
    expect(csv).toContain("2026-03-11,2,Hat,missing");
    expect(csv).not.toContain("Old");
    expect(csv).toContain("not tax advice");
  });
  it("escapes cells and blocks spreadsheet formulas", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-12.50")).toBe("-12.50");
  });
});
