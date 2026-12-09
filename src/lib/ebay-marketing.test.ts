import { describe, expect, it } from "vitest";
import { adFeeFor, buildAdsByListingId, buildCampaign, buildMarkdownPromotion, isValidAdRate } from "./ebay-marketing";

describe("marketing request builders", () => {
  const start = new Date("2026-12-01T00:00:00Z");
  it("markdown sale: scheduled, % off listed items, 14 days, no free shipping", () => {
    const b = buildMarkdownPromotion({ name: "Listflow 10% off", percent: 10, listingIds: ["123456789"], imageUrl: "https://i.ebayimg.com/x.jpg", start });
    expect(b).toMatchObject({ promotionStatus: "SCHEDULED", marketplaceId: "EBAY_US", applyFreeShipping: false, endDate: "2026-12-15T00:00:00.000Z" });
    expect(b.selectedInventoryDiscounts[0]).toEqual({ discountBenefit: { percentageOffItem: "10" }, inventoryCriterion: { inventoryCriterionType: "INVENTORY_BY_VALUE", listingIds: ["123456789"] }, ruleOrder: 1 });
  });
  it("rejects bad % and empty/huge lists", () => {
    expect(() => buildMarkdownPromotion({ name: "x", percent: 4, listingIds: ["1"], imageUrl: "", start })).toThrow();
    expect(() => buildMarkdownPromotion({ name: "x", percent: 10, listingIds: [], imageUrl: "", start })).toThrow();
  });
  it("campaign is cost-per-sale at the chosen rate", () => {
    expect(buildCampaign(3, start).fundingStrategy).toEqual({ fundingModel: "COST_PER_SALE", bidPercentage: "3.0" });
    expect(buildAdsByListingId(["1", "2"], 2.5).requests).toEqual([{ listingId: "1", bidPercentage: "2.5" }, { listingId: "2", bidPercentage: "2.5" }]);
  });
  it("ad rate + fee math", () => {
    expect(isValidAdRate(3)).toBe(true);
    expect(isValidAdRate(1.9)).toBe(false);
    expect(isValidAdRate(2.55)).toBe(false);
    expect(isValidAdRate(25)).toBe(false);
    expect(adFeeFor(40, 3)).toBe(1.2);
  });
});

describe("volume pricing (review item 21)", () => {
  it("builds eBay's store-wide Buy 2 / Buy 3 discount", async () => {
    const { buildVolumeDiscount, validVolumeTiers } = await import("./ebay-marketing");
    const b = buildVolumeDiscount([10, 15], new Date("2026-12-10T00:00:00Z"));
    expect(b).toMatchObject({ promotionType: "VOLUME_DISCOUNT", applyDiscountToSingleItemOnly: false, inventoryCriterion: { inventoryCriterionType: "INVENTORY_ANY" }, promotionStatus: "SCHEDULED" });
    expect(b.discountRules.map((r) => [r.discountSpecification.minQuantity, r.discountBenefit.percentageOffOrder, r.ruleOrder])).toEqual([[1, "0", 1], [2, "10", 2], [3, "15", 3]]);
    expect(validVolumeTiers([10, 15])).toBe(true);
    expect(validVolumeTiers([15, 10])).toBe(false);
    expect(validVolumeTiers([4, 10])).toBe(false);
    expect(validVolumeTiers([10])).toBe(false);
  });
});
