import { describe, it, expect } from "vitest";
import { monthlyProfit } from "./store-profit";
import { buildTaxCsv, periodFor } from "./tax-export";
import type { LedgerTx } from "./ledger";

const tx = (o: Partial<LedgerTx>): LedgerTx => ({ id: Math.random().toString(), type: "SALE", status: "PAYOUT", date: "2026-03-10T00:00:00Z", orderId: "o1", payoutId: null, feeType: null, memo: null, amountCents: 0, feeCents: 0, ...o });

describe("whole-store profit by month", () => {
  const ledger = [
    tx({ amountCents: 8640, feeCents: 1360 }),
    tx({ type: "SHIPPING_LABEL", amountCents: -500 }),
    tx({ date: "2026-04-02T00:00:00Z", amountCents: 4320, feeCents: 680 }), // an eBay-app import sale Listflow never listed
  ];
  const sold = [
    { listingId: "1", title: "Tee", soldAt: "2026-03-10T00:00:00Z", cost: 4 },
    { listingId: "2", title: "Imported hat", soldAt: "2026-04-02T00:00:00Z", cost: null },
  ];
  const now = Date.UTC(2026, 4, 15);
  it("months up to today; profit = net from eBay − entered costs; missing costs counted, not zeroed", () => {
    const { months, total } = monthlyProfit(ledger, sold, 2026, now);
    expect(months.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"]);
    expect(months[2]).toMatchObject({ grossSales: 100, netFromEbay: 81.4, cogs: 4, profit: 77.4, itemsSold: 1, missingCost: 0 });
    expect(months[3]).toMatchObject({ grossSales: 50, cogs: 0, missingCost: 1, itemsSold: 1 });
    expect(total).toMatchObject({ itemsSold: 2, missingCost: 1 });
  });
  it("the year total matches the Taxes export", () => {
    const { total } = monthlyProfit(ledger, sold, 2026, Date.UTC(2027, 0, 5));
    const { summary } = buildTaxCsv({ period: periodFor(2026), ledger, sold });
    expect(total.netFromEbay).toBeCloseTo(summary.netFromEbay, 2);
    expect(total.profit).toBeCloseTo(summary.profit, 2);
    expect(total.missingCost).toBe(summary.itemsMissingCost);
  });
});
