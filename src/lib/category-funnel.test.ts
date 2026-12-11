import { describe, it, expect } from "vitest";
import { buildFunnel, verdictFor, MAX_ROWS, type FunnelLive, type FunnelSale } from "./category-funnel";
import type { ListingTraffic } from "./ebay-traffic";

const now = Date.parse("2026-12-11T00:00:00Z");
const live = (id: string, category: string | null, price = 20): FunnelLive => ({ listingId: id, category, price });
const tr = (id: string, impressions: number, views: number): ListingTraffic => ({ listingId: id, impressions, views, ctr: null, transactions: null });
const sale = (category: string | null, price: number, soldAt = "2026-12-01T00:00:00Z"): FunnelSale => ({ category, price, soldAt });

describe("category funnel", () => {
  it("adds up live items, traffic and recent sales per category", () => {
    const rows = buildFunnel(
      [live("1", "T-Shirts", 20), live("2", "T-Shirts", 30), live("3", "Jeans", 40)],
      [tr("1", 100, 2), tr("2", 300, 6), tr("3", 10, 0)],
      [sale("T-Shirts", 25), sale("T-Shirts", 15, "2026-10-01T00:00:00Z"), sale(null, 10)],
      now,
    );
    const tees = rows.find((r) => r.category === "T-Shirts")!;
    expect(tees).toMatchObject({ live: 2, impressions: 400, views: 8, ctr: 2, sales: 1, avgAsking: 25, avgSold: 25, verdict: "selling" });
    expect(tees.sellThrough).toBeCloseTo(33.3);
    expect(rows.find((r) => r.category === "Other")).toMatchObject({ live: 0, sales: 1 });
  });
  it("says where buyers drop off", () => {
    expect(verdictFor({ live: 10, impressions: 100, views: 5, ctr: 5, sales: 0 })).toBe("not_seen");
    expect(verdictFor({ live: 10, impressions: 5000, views: 10, ctr: 0.2, sales: 0 })).toBe("not_clicked");
    expect(verdictFor({ live: 10, impressions: 5000, views: 60, ctr: 1.2, sales: 0 })).toBe("not_bought");
    expect(verdictFor({ live: 2, impressions: 5000, views: 60, ctr: 1.2, sales: 0 })).toBe("too_few");
    expect(verdictFor({ live: 1, impressions: 0, views: 0, ctr: null, sales: 1 })).toBe("selling");
  });
  it("folds small categories into Other to keep the list short", () => {
    const items = Array.from({ length: 20 }, (_, i) => live(String(i), `Cat ${String(i).padStart(2, "0")}`));
    const rows = buildFunnel(items, [], [], now);
    expect(rows).toHaveLength(MAX_ROWS);
    expect(rows[rows.length - 1]).toMatchObject({ category: "Other", live: 20 - (MAX_ROWS - 1) });
  });
});
