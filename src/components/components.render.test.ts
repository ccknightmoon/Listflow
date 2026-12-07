import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ push: () => {} }) }));

import BottomNav from "./BottomNav";
import NewListingSheet from "./NewListingSheet";
import { ListSkeleton, EmptyState } from "./ui";

describe("shared UI renders", () => {
  it("bottom nav: Home, Inventory, +, Sales, More — 5 slots, 44px+ targets", () => {
    const html = renderToString(createElement(BottomNav));
    expect(html).toContain('aria-label="Start a listing"');
    for (const label of ["Home", "Inventory", "Sales", "More"]) expect(html).toContain(label);
    expect(html).toContain("grid-cols-5");
    expect(html).toContain("min-h-[48px]");
    expect(html).toContain("safe-area-inset-bottom");
  });
  it("new-listing sheet: Take photos (in-app camera) + camera roll picker, both via batch", () => {
    const html = renderToString(createElement(NewListingSheet, { open: true, onClose: () => {} }));
    expect(html).toContain("Take photos");
    expect(html).toContain("Upload from camera roll");
    expect(html).toContain('multiple=""');
    expect(renderToString(createElement(NewListingSheet, { open: false, onClose: () => {} }))).toBe("");
  });
  it("skeleton and empty state", () => {
    expect(renderToString(createElement(ListSkeleton, { rows: 3, label: "Loading drafts…" }))).toContain("Loading drafts…");
    expect(renderToString(createElement(EmptyState, { title: "No drafts yet", body: "Tap + to start" }))).toContain("No drafts yet");
  });
});

describe("nav hidden on focused screens", () => {
  it("renders nothing on New Listing", async () => {
    vi.resetModules();
    vi.doMock("next/navigation", () => ({ usePathname: () => "/new-listing", useRouter: () => ({ push: () => {} }) }));
    const { default: Nav } = await import("./BottomNav");
    expect(renderToString(createElement(Nav))).toBe("");
  });
});

import NeedsAttention from "./NeedsAttention";
describe("NeedsAttention", () => {
  const zero = { toShip: 0, offers: 0, questions: 0, failedListings: 0, draftsNeedPhoto: 0, draftsNeedPrice: 0, stale: 0 };
  it("shows rows with one-tap links, most urgent first", () => {
    const html = renderToString(createElement(NeedsAttention, { counts: { ...zero, toShip: 2, draftsNeedPrice: 5 } }));
    expect(html.indexOf("Orders to ship")).toBeLessThan(html.indexOf("Drafts missing a price"));
    expect(html).toContain('href="/inventory?status=draft&amp;filter=needs-price"');
  });
  it("says all caught up when everything is zero", () => {
    expect(renderToString(createElement(NeedsAttention, { counts: zero }))).toContain("All caught up");
  });
});
