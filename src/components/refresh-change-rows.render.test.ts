// Refresh listing preview rows: checkboxes follow the ticks (price/category
// unticked by default), title editable with x/80, eBay HTML shown inert.
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RefreshChangeRows from "./RefreshChangeRows";
import { defaultTicks, type ChangeKey, type RefreshPlan } from "@/lib/listing-refresh";

const plan: RefreshPlan = {
  draftId: "d", listingId: "1", sku: "1750", imported: false, baseHash: null,
  changes: [
    { key: "title", label: "Title", short: "title", before: "Dave Matthew’s band  Stand up 2005 Tee Music Sz M", after: "x", defaultOn: true },
    { key: "specifics", label: "Item specifics", short: "1 specific", before: "9 on eBay", after: "10 after", detail: ["+ Department: Men"], defaultOn: true },
    { key: "price", label: "Price (pricing coach)", short: "price", before: "$30.00", after: "$24.99", defaultOn: false },
    { key: "category", label: "eBay category", short: "category", before: "Coats", after: "T-Shirts", defaultOn: false, note: "eBay may refuse" },
  ],
  proposal: {}, beforeHtml: "<script>alert(1)</script><p>old</p>", afterHtml: "<p>new</p>", photoUrls: [], notes: [], aiUsed: 1,
};

const html = () => renderToStaticMarkup(createElement(RefreshChangeRows, {
  plan, ticks: defaultTicks(plan.changes), onToggle: () => {}, title: "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Medium Fruit of the Loom", onTitle: () => {},
}));

describe("RefreshChangeRows", () => {
  it("ticks improvements, leaves price and category unticked", () => {
    const h = html();
    const boxes = [...h.matchAll(/<input type="checkbox"[^>]*aria-label="([^"]+)"[^>]*>/g)].map((m) => [m[1], /checked=""/.test(m[0])]);
    expect(boxes).toEqual([["Title", true], ["Item specifics", true], ["Price (pricing coach)", false], ["eBay category", false]]);
  });
  it("shows the old title struck through, the new one editable with its x/80 counter, and the diff lines", () => {
    const h = html();
    expect(h).toContain("line-through");
    expect(h).toContain('maxLength="80"');
    expect(h).toContain("73/80");
    expect(h).toContain("+ Department: Men");
    expect(h).toContain("eBay may refuse");
  });
  it("nothing to change → says so", () => {
    expect(renderToStaticMarkup(createElement(RefreshChangeRows, { plan: { ...plan, changes: [] }, ticks: new Set<ChangeKey>(), onToggle: () => {}, title: "", onTitle: () => {} }))).toMatch(/Already up to date/);
  });
});
