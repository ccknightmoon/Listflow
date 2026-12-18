import { describe, it, expect } from "vitest";
import { findHolder, liveSkuText, normSku, skuConfirmed } from "./sku-live-core";

const listed = { id: "d1", title: "Wilsons Leather Jacket", custom_sku: "1777", ebay_listing_id: "111" };

describe("findHolder", () => {
  it("finds a listed draft with the same SKU (case and spaces ignored)", () => {
    expect(findHolder(" 1777 ", { draftId: "d2" }, [listed], null)).toEqual({ itemId: "111", title: "Wilsons Leather Jacket", draftId: "d1" });
    expect(findHolder("abc1", {}, [{ ...listed, custom_sku: "ABC1" }], null)?.itemId).toBe("111");
  });
  it("never warns about the item itself", () => {
    expect(findHolder("1777", { draftId: "d1" }, [listed], null)).toBeNull();
    expect(findHolder("1777", { listingId: "111" }, [listed], [{ listingId: "111", title: "x", sku: "1777" }])).toBeNull();
  });
  it("sold, lot pieces and unlisted drafts don't count", () => {
    expect(findHolder("1777", {}, [{ ...listed, sold_at: "2026-12-01" }], null)).toBeNull();
    expect(findHolder("1777", {}, [{ ...listed, lot_parent_id: "L" }], null)).toBeNull();
    expect(findHolder("1777", {}, [{ ...listed, ebay_listing_id: null }], null)).toBeNull();
  });
  it("a listed draft that eBay no longer shows live doesn't count", () => {
    expect(findHolder("1777", {}, [listed], [{ listingId: "999", title: "other", sku: "5" }])).toBeNull();
  });
  it("scheduled drafts count", () => {
    expect(findHolder("1777", {}, [{ ...listed, ebay_listing_id: null, ebay_scheduled_for: "2026-12-20" }], null)?.scheduled).toBe(true);
  });
  it("finds listings made outside Listflow from eBay's active list", () => {
    expect(findHolder("1792", {}, [], [{ listingId: "222", title: "Jacket", sku: "1792" }])).toEqual({ itemId: "222", title: "Jacket" });
  });
  it("blank SKU never matches", () => {
    expect(findHolder("  ", {}, [{ ...listed, custom_sku: "" }], [{ listingId: "1", title: "x", sku: "" }])).toBeNull();
  });
});

describe("words and confirmation", () => {
  it("names the SKU, item and listing", () => {
    const t = liveSkuText("1777", { itemId: "111", title: "Wilsons Leather Jacket" });
    expect(t.title).toBe("SKU 1777 is already on a live eBay listing");
    expect(t.message).toContain("item 111");
  });
  it("a confirmation only covers the exact SKU confirmed", () => {
    expect(skuConfirmed("1777", "1777")).toBe(true);
    expect(skuConfirmed("1778", "1777")).toBe(false);
    expect(skuConfirmed("", "")).toBe(false);
    expect(normSku(null)).toBe("");
  });
});
