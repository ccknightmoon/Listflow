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
    expect(html).toContain("SMART_RELIST_ENABLED");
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
