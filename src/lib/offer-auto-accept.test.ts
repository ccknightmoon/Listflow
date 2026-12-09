import { describe, it, expect } from "vitest";
import { autoAcceptFor, autoAcceptAfterDrop, reviseAutoAcceptXml, isValidAutoAcceptPct, AUTO_ACCEPT_ERROR } from "./offer-auto-accept";
import { buildTradingItemXml } from "./trading-listing";

describe("Best Offer auto-accept", () => {
  it("sits between the floor and the price", () => {
    expect(autoAcceptFor(50, 40, 90)).toBe(45);
    expect(autoAcceptFor(49.99, null, 90)).toBe(44.99);
    expect(autoAcceptFor(50, 45, 90)).toBeNull(); // not above the floor
    expect(autoAcceptFor(50, 40, null)).toBeNull(); // off
    expect(autoAcceptFor(1, null, 90)).toBeNull(); // under eBay's minimum
    expect(isValidAutoAcceptPct(99)).toBe(false);
  });
  it("goes into the listing with the floor below it", () => {
    const xml = buildTradingItemXml({ title: "T", descriptionHtml: "d", price: 50, bestOffer: { enabled: true, autoDecline: 40, autoAccept: 45 } } as never);
    expect(xml).toContain("<BestOfferAutoAcceptPrice currencyID=\"USD\">45.00</BestOfferAutoAcceptPrice><MinimumBestOfferPrice currencyID=\"USD\">40.00</MinimumBestOfferPrice>");
  });
  it("moves under a lower price after a drop, or is removed", () => {
    expect(autoAcceptAfterDrop(50, 45, 40, 30)).toBe(36);
    expect(autoAcceptAfterDrop(50, 45, 40, 36)).toBeNull();
    expect(reviseAutoAcceptXml("123456789012", null)).toContain("<DeletedField>Item.ListingDetails.BestOfferAutoAcceptPrice</DeletedField>");
    expect(reviseAutoAcceptXml("123456789012", 36)).toContain("<BestOfferAutoAcceptPrice currencyID=\"USD\">36.00</BestOfferAutoAcceptPrice>");
    expect(AUTO_ACCEPT_ERROR.test("The Best Offer auto accept price must be less than the Buy It Now price")).toBe(true);
  });
});
