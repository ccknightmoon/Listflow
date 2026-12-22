import { describe, expect, it } from "vitest";
import { isCopyOfSameItem, SKU_CLASH_TEXT, skuHolder, skuTakenMessage } from "./sku-holder";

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

// Sel's Dec 19-20 batches: the same photos went through twice.
describe("older copy of the same item (same photos)", () => {
  it("the three real pairs count as copies", () => {
    expect(isCopyOfSameItem(
      { title: "Vintage 2000s Astros 05 National League Champions T-Shirt Men's Size XL Black", photo_hash: "21cc0f5855aeb6ac" },
      { title: "Vintage 2000s Astros 05 National League Champions T-Shirt Men's Size XL Black", photo_hash: "23cc0f5855aea6ac" },
    )).toBe(true);
    expect(isCopyOfSameItem(
      { title: "Mossy Oak Men's Long Sleeve T-Shirt Chest Pocket Ribbed Collar Cuffs XL Brown", photo_hash: "47adba5225ecd8a9" },
      { title: "Mossy Oak Men's Long Sleeve T-Shirt Chest Pocket Ribbed Collar Cuffs XL Brown", photo_hash: "472db25625ecd8b9" },
    )).toBe(true);
    // 8 bits apart: needs the titles to agree too.
    expect(isCopyOfSameItem(
      { title: "Wu-tang Clan October 06, 2022 Petco Park San Diego Hip Hop T-Shirt Size XL Tan", photo_hash: "4b273b37331b75d7" },
      { title: "Wu-tang Clan Petco Park 2022 Hip Hop Rap Tee Water Tower T-Shirt Size XL Tan", photo_hash: "6f263b33335b35d6" },
    )).toBe(true);
  });
  it("a different item never counts (similar photo but another title, or no photo hash)", () => {
    expect(isCopyOfSameItem(
      { title: "Chicago Bears NFL Football Bear Head Logo Tee", photo_hash: "4b273b37331b75d7" },
      { title: "Wu-tang Clan Petco Park 2022 Hip Hop Rap Tee Water Tower T-Shirt Size XL Tan", photo_hash: "6f263b33335b35d6" },
    )).toBe(false);
    expect(isCopyOfSameItem({ title: "Same tee", photo_hash: null }, { title: "Same tee", photo_hash: "6f263b33335b35d6" })).toBe(false);
    expect(isCopyOfSameItem({ title: "Same tee", photo_hash: "0000000000000000" }, { title: "Same tee", photo_hash: "ffffffffffffffff" })).toBe(false);
  });
  it("the batch screen recognises every SKU clash wording", () => {
    expect(SKU_CLASH_TEXT.test(skuTakenMessage("1817", skuHolder({ id: "a", title: "Astros tee" })))).toBe(true);
    expect(SKU_CLASH_TEXT.test(skuTakenMessage("1817", skuHolder({ id: "a", title: "Tee", ebay_listing_id: "1" })))).toBe(true);
    expect(SKU_CLASH_TEXT.test(skuTakenMessage("1817", null))).toBe(true);
    expect(SKU_CLASH_TEXT.test("Price must be at least $0.99")).toBe(false);
  });
});
