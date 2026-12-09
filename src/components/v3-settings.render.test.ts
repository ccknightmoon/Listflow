import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { PhotoFixSettingsView } from "./V3Settings";

describe("Settings → Photos", () => {
  it("explains what auto-fix does and that originals are kept", () => {
    const html = renderToString(createElement(PhotoFixSettingsView, { enabled: true, onChange: () => {} }));
    expect(html).toContain("Auto-fix new photos");
    expect(html).toContain("original is kept");
    expect(html).toContain('aria-checked="true"');
  });
});

import { ReadyRowsView } from "./ListAllReady";
describe("List all ready progress list", () => {
  it("shows per-item results and a retry for the ones eBay refused", () => {
    const html = renderToString(createElement(ReadyRowsView, { rows: [
      { id: "a", title: "Nike Hoodie", thumbnail: null, status: "queued", message: "eBay accepted it — listing now" },
      { id: "b", title: "Polo", thumbnail: null, status: "rejected", message: "Size is missing" },
    ], onRetry: () => {} }));
    expect(html).toContain("Nike Hoodie");
    expect(html).toContain("Size is missing");
    expect(html).toContain("Check again");
  });
});

import { SmartRelistView } from "./V3Settings";
describe("Smart relisting card", () => {
  const base = { enabled: false, minDays: 60, onEnabled: () => {}, onMinDays: () => {}, onPreview: () => {}, onRelist: () => {}, busy: false, note: null };
  it("off by default and explains the safety rules", () => {
    const html = renderToString(createElement(SmartRelistView, { ...base, preview: null }));
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("under its floor or cost");
  });
  it("preview lists items; the relist button stays disabled until switch + server switch are on", () => {
    const preview = { live: false, plan: { relist: [{ listingId: "1", title: "Old Tee", price: 20, ageDays: 95 }], skipped: [] }, labels: {} };
    const html = renderToString(createElement(SmartRelistView, { ...base, enabled: true, preview }));
    expect(html).toContain("Old Tee");
    expect(html).toMatch(/disabled=""[^>]*>Relist these/);
    expect(html).toContain("switched off for the whole app"); // plain words, no env names (review item 12)
    expect(html).not.toContain("SMART_RELIST_ENABLED");
  });
});

import { BundleOffersView } from "./V3Settings";
describe("Bundle offers card", () => {
  it("off by default, says floors/costs are respected, shows the exact message in preview", () => {
    const preview = { live: true, plan: { offers: [{ buyer: "anna", items: [], listTotal: 60, bundlePrice: 54, percentOff: 10, message: "Hi anna, thank you" }], skipped: [] } };
    const html = renderToString(createElement(BundleOffersView, { enabled: false, percentOff: 10, onEnabled: () => {}, onPercent: () => {}, preview, onPreview: () => {}, onSend: () => {}, busy: false, note: null }));
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("Never below each item");
    expect(html).toContain("Hi anna, thank you");
    expect(html).toContain("Turn the switch on to send.");
  });
});

import { CoachList } from "./business/PricingCoachPanel";
describe("Pricing coach list", () => {
  it("shows the reason, the suggestion and one-tap Adjust; empty = reassuring line", () => {
    const f = { listingId: "1", draftId: "d", title: "Nike Hoodie", price: 59, suggested: 37.99, soldCount: 3, soldMedian: 34, soldLow: 30, soldHigh: 38, overBy: 74, reason: "You sold 3 like this" };
    const html = renderToString(createElement(CoachList, { flags: [f], onAdjust: () => {}, onDismiss: () => {}, busyId: null }));
    expect(html).toContain("You sold 3 like this");
    expect(html).toContain("37.99");
    expect(html).toContain("Adjust");
    expect(renderToString(createElement(CoachList, { flags: [], onAdjust: () => {}, onDismiss: () => {}, busyId: null }))).toContain("Nothing stands out");
  });
});

import { WeeklyView } from "./business/WeeklyPanel";
import { buildWeeklySummary } from "@/lib/weekly-summary";
describe("This week panel", () => {
  it("shows sold/profit, says which costs are missing, stuck and source-more lists", () => {
    const now = Date.parse("2026-12-07T12:00:00Z");
    const s = buildWeeklySummary([{ title: "Nike Hoodie", price: 40, fee: 5, cost: null, brand: "Nike", itemType: "Hoodie", soldAt: "2026-12-05T00:00:00Z" }], [{ title: "Old tee", price: 20, listedAt: "2026-09-01T00:00:00Z", brand: null, itemType: null }], now);
    const html = renderToString(createElement(WeeklyView, { s }));
    expect(html).toContain("Nike Hoodie");
    expect(html).toContain("no cost entered");
    expect(html).toContain("Old tee");
  });
});

import { StoreProfitView } from "./business/StoreProfitPanel";
describe("Store profit panel", () => {
  it("monthly table with a total row and the list of sales missing a cost (imports marked)", () => {
    const m = { month: "2026-03", grossSales: 100, ebayCosts: -18.6, netFromEbay: 81.4, cogs: 4, profit: 77.4, itemsSold: 1, missingCost: 1 };
    const html = renderToString(createElement(StoreProfitView, { months: [m], total: { ...m, month: "2026" }, missing: [{ title: "Imported hat", soldAt: "2026-03-02T00:00:00Z", draftId: "d1", listingId: "1", imported: true }] }));
    expect(html).toContain("Total 2026");
    expect(html).toContain("Imported hat");
    expect(html).toContain("from the eBay app");
    expect(html).toContain("not tax advice");
  });
});

import { TipsView } from "./business/SourcingTipsPanel";
describe("Sourcing tips panel", () => {
  it("is honest when the tips are general patterns", () => {
    const html = renderToString(createElement(TipsView, { tips: [{ label: "Hoodies", lift: 0, windowSales: 0, totalSales: 0, text: "Hoodies: usually sell well", source: "general" }], window: "Nov–Dec", enoughHistory: false, sales: 3 }));
    expect(html).toContain("general resale patterns");
    expect(html).toContain("Hoodies: usually sell well");
  });
});
