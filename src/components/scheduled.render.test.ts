import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/inventory", useRouter: () => ({ push: () => {}, replace: () => {} }) }));

import { setPageCache } from "@/lib/page-cache";
import ScheduledView from "./inventory/ScheduledView";
import ScheduledHomeCard from "./ScheduledHomeCard";

const soon = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const rows = [
  { listingId: "111", draftId: "d1", sku: "1770", title: "Slayer Tee", thumbnail: null, price: 24.99, startTime: soon(60) },
  { listingId: "222", draftId: "d2", sku: "1769", title: "Abercrombie Tee", thumbnail: null, price: 19.99, startTime: soon(61) },
];

describe("Scheduled screens", () => {
  it("Home card shows the count and links to the Scheduled list", () => {
    setPageCache("home:scheduled", rows);
    const html = renderToString(createElement(ScheduledHomeCard)).replace(/<!-- -->/g, "");
    expect(html).toContain("2 scheduled");
    expect(html).toContain('href="/inventory?status=scheduled"');
  });
  it("Home card is hidden when nothing waits", () => {
    setPageCache("home:scheduled", []);
    expect(renderToString(createElement(ScheduledHomeCard))).toBe("");
  });
  it("Scheduled list shows SKUs first, opens the editor back to the list, and offers to reorder times", () => {
    setPageCache("inventory:scheduled", rows);
    const html = renderToString(createElement(ScheduledView)).replace(/<!-- -->/g, "");
    expect(html).toContain('aria-label="SKU 1770, change it"');
    expect(html).toContain("Slayer Tee");
    expect(html).toContain(`/drafts/d1?from=${encodeURIComponent("/inventory?status=scheduled").replace(/&/g, "&amp;")}`);
    expect(html).toContain("out of SKU order");
    expect(html.indexOf("1770")).toBeLessThan(html.indexOf("1769")); // go-live order
  });
});
