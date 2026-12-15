import { describe, expect, it } from "vitest";
import { skuHolder, skuTakenMessage } from "./sku-holder";

describe("SKU already on another draft", () => {
  it("an unlisted leftover draft (Sel's old 1772 jacket) can give its SKU up", () => {
    const h = skuHolder({ id: "a", title: "Wilsons Leather Jacket", ebay_listing_id: null });
    expect(h.canTake).toBe(true);
    expect(skuTakenMessage("1772", h)).toContain("isn't listed");
  });
  it("listed, scheduled and lot items keep their SKU", () => {
    expect(skuHolder({ id: "a", ebay_listing_id: "123" }).canTake).toBe(false);
    expect(skuHolder({ id: "a", ebay_scheduled_for: "2026-12-15T10:00:00Z" }).canTake).toBe(false);
    expect(skuHolder({ id: "a", lot_parent_id: "b" }).canTake).toBe(false);
    expect(skuTakenMessage("1772", skuHolder({ id: "a", title: "Tee", ebay_listing_id: "1" }))).toContain("Choose a different SKU");
  });
  it("no holder found keeps the old message", () => {
    expect(skuTakenMessage("1772", null)).toMatch(/already used/);
  });
});
