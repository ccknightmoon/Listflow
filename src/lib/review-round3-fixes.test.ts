// Review round 3 (Dec 10, 2026): money and settings bugs found in the
// newest features. Each test names the bug it guards.
import { describe, it, expect, vi } from "vitest";
import { buildTaxCsv, otherSalesCents, periodFor } from "./tax-export";
import { monthlyProfit } from "./store-profit";
import { elsewhereHaulSale, haulSummary, type Haul } from "./hauls";
import { processPrice, type PriceJobDeps } from "./jobs/price-job";
import { fetchAfterSaleConversations } from "./ebay-after-sale";
import type { Job } from "./jobs/types";

const job = (input: Record<string, unknown>): Job => ({
  id: "j1", user_id: "u1", batch_id: "b1", item_key: "x", kind: "price", status: "running",
  attempts: 1, max_attempts: 4, run_after: "", locked_until: null, lease_token: "t", input, result: null, draft_id: null, error: null,
  created_at: "", updated_at: "", finished_at: null,
});

describe("sold on another site counts its money, not just its cost", () => {
  const sold = [
    { listingId: "111", title: "Tee", soldAt: "2026-03-05T12:00:00Z", cost: 4, elsewherePlace: "poshmark", elsewherePrice: 30 },
    { listingId: "222", title: "Hoodie", soldAt: "2026-03-06T12:00:00Z", cost: 6 },
  ];

  it("tax export adds other-site sales to profit and names where each sold", () => {
    const { csv, summary } = buildTaxCsv({ period: periodFor(2026, 1), ledger: [], sold });
    expect(otherSalesCents(sold)).toBe(3000);
    expect(summary.otherPlatformSales).toBe(30);
    expect(summary.profit).toBe(20); // 0 from eBay + 30 other - 10 costs
    expect(csv).toContain("Sales on other sites");
    expect(csv).toMatch(/Tee,4\.00,poshmark,30\.00/);
    expect(csv).toMatch(/Hoodie,6\.00,eBay,/);
  });

  it("store profit by month includes them", () => {
    const { months, total } = monthlyProfit([], sold, 2026, Date.parse("2026-04-15T00:00:00Z"));
    expect(months[2].otherSales).toBe(30);
    expect(months[2].profit).toBe(20);
    expect(total.otherSales).toBe(30);
  });

  it("no other-site sales: the export reads exactly as before", () => {
    const { csv } = buildTaxCsv({ period: periodFor(2026, 1), ledger: [], sold: [sold[1]] });
    expect(csv).not.toContain("Sales on other sites");
  });

  it("hauls count the entered price with no eBay fee", () => {
    const s = elsewhereHaulSale({ id: "d1", ebay_listing_id: "111", sold_at: "2026-03-05T12:00:00Z", sold_elsewhere_platform: "depop", sold_elsewhere_price: "25" });
    expect(s).toEqual({ listingId: "111", itemTotal: 25, fee: 0, soldAt: "2026-03-05T12:00:00Z" });
    expect(elsewhereHaulSale({ id: "d2", ebay_listing_id: "222", sold_at: "2026-03-05T12:00:00Z" })).toBeNull();
    const haul = { id: "h1", name: "Bins", source: null, boughtOn: "2026-03-01", totalCost: 10, weightLb: null, notes: null, splitMode: "even" } as unknown as Haul;
    const sum = haulSummary(haul, [{ id: "d1", haulId: "h1", title: "Tee", costBasis: 10, listingId: "111", price: 40 }], [s!]);
    expect(sum.sold).toBe(1);
  });
});

describe("a price raise keeps auto-accept at the same share of the price", () => {
  const conn = { userId: "u1" } as never;
  const deps = (over: Partial<PriceJobDeps> = {}): PriceJobDeps => ({
    ebayConnection: async () => conn,
    draftPriceInfo: async () => ({ costBasis: null, offerFloor: 20, sku: null }),
    revisePrice: vi.fn(async () => ({ ok: true })),
    savePrice: vi.fn(async () => null),
    afterRaise: vi.fn(async () => true),
    ...over,
  });
  const base = { listingId: "123456789012", draftId: "d1", minPrice: null, keepAboveOfferFloor: false, title: "Tee", thumbnail: null };

  it("raise -> auto-accept is moved", async () => {
    const d = deps();
    await processPrice(job({ ...base, from: 40, to: 60 }), d);
    expect(d.afterRaise).toHaveBeenCalledWith(conn, "123456789012", 40, 60);
  });

  it("drop or a refused price -> nothing extra is sent", async () => {
    const d = deps();
    await processPrice(job({ ...base, from: 40, to: 36 }), d);
    expect(d.afterRaise).not.toHaveBeenCalled();
    const refused = deps({ revisePrice: async () => ({ ok: false, error: "nope" }) });
    await processPrice(job({ ...base, from: 40, to: 60 }), refused);
    expect(refused.afterRaise).not.toHaveBeenCalled();
  });
});

describe("after-sale messages need the seller's eBay name", () => {
  it("unknown name -> no conversations (can't tell answered ones apart)", async () => {
    expect(await fetchAfterSaleConversations(null, [])).toEqual([]);
  });
});
