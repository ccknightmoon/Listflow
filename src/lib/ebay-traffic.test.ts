import { describe, expect, it } from "vitest";
import { parseTraffic, trafficPath } from "./ebay-traffic";

describe("traffic report", () => {
  it("builds a 30-day listing report request", () => {
    const p = trafficPath(new Date("2026-11-26T12:00:00Z"));
    expect(p).toContain("dimension=LISTING");
    expect(decodeURIComponent(p)).toContain("date_range:[20261027..20261126]");
    expect(decodeURIComponent(p)).toContain("marketplace_ids:{EBAY_US}");
  });
  it("parses records by the header's metric order", () => {
    const rows = parseTraffic({
      header: { metrics: [{ key: "LISTING_VIEWS_TOTAL" }, { key: "LISTING_IMPRESSION_TOTAL" }, { key: "CLICK_THROUGH_RATE" }] },
      records: [
        { dimensionValues: [{ value: "123456789" }], metricValues: [{ value: 12 }, { value: 800 }, { value: 1.5 }] },
        { dimensionValues: [{ value: "junk" }], metricValues: [] },
      ],
    });
    expect(rows).toEqual([{ listingId: "123456789", views: 12, impressions: 800, ctr: 1.5, transactions: null }]);
    expect(parseTraffic(null)).toEqual([]);
  });
});
