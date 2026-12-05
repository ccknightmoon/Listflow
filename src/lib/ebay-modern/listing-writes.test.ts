/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles for GraphQL answers */
import { describe, it, expect } from "vitest";
import { createListingInput, updateListingInput, endListingInput, toTradingResult, errorToTradingResult, listingItemCallModern, endListingModern, relistListingModern, bestOfferInput, CREATE_LISTING, UPDATE_LISTING } from "./listing-writes";
import { ModernApiError } from "./graphql";
import type { TradingItemInput } from "@/lib/trading-listing";

const ITEM: TradingItemInput = {
  title: "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Men's Medium Fruit of the Loom",
  descriptionHtml: "<p>Tee</p>",
  categoryId: "15687",
  conditionId: 3000,
  conditionDescription: "Small mark on hem",
  aspects: { Brand: ["Fruit of the Loom"], Size: ["M"], Empty: [" "] },
  pictureUrls: ["https://x/1.jpg", "https://x/2.jpg"],
  price: 34.99,
  quantity: 1,
  sku: "1801",
  uuid: "ABCDEF0123456789ABCDEF0123456789",
  policies: { shippingProfileId: "S1", returnProfileId: "R1", paymentProfileId: "P1" },
  package: { weightOz: 7.2, lengthIn: 10, widthIn: 8, heightIn: 1.4, packageType: "PACKAGE_THICK_ENVELOPE" },
  storeCategoryId: "99",
  postalCode: "33125",
  forAdd: true,
  bestOffer: { enabled: true, autoDecline: 25, autoAccept: 30 },
};

describe("Listing API write inputs", () => {
  it("createListing carries everything the Trading add carried", () => {
    const i = createListingInput(ITEM, { validate: false }) as Record<string, any>;
    expect(i.marketplace).toBe("EBAY_US");
    expect(i.idempotencyKey).toBe("abcdef0123456789abcdef0123456789");
    expect(i.sku).toBeUndefined(); // SKU goes on the item (Custom label), no SKU tracking
    expect(i.options).toBeUndefined();
    expect(i.product.title).toBe(ITEM.title);
    expect(i.product.categories).toEqual({ primaryCategoryId: "15687", storePrimaryCategoryId: "99" });
    expect(i.product.imageUrls).toEqual(ITEM.pictureUrls);
    expect(i.product.itemCondition).toEqual({ conditionId: "3000", conditionDescription: "Small mark on hem" });
    expect(i.product.aspects).toEqual([{ name: "Brand", values: ["Fruit of the Loom"] }, { name: "Size", values: ["M"] }]);
    expect(i.listingItems.items[0]).toEqual({ sku: "1801", itemTerms: { availability: { quantityAvailable: 1 }, pricingTerms: { fixedPrice: "34.99" } } });
    expect(i.listingTerms.lifecycleTerms).toEqual({ listingDurationInDays: "GTC" });
    expect(i.listingTerms.listingFormat).toBe("FIXED_PRICE");
    expect(i.listingTerms.itemLocation).toEqual({ country: "US", postalCode: "33125" });
    expect(i.listingTerms.fulfillmentTerms.shippingTerms).toEqual({ businessPolicy: { businessPolicyId: "S1" } });
    expect(i.listingTerms.fulfillmentTerms.packageSpecifications).toMatchObject({ measurementSystem: "ENGLISH", packageWeight: { majorUnit: 0, minorUnit: 8 } });
    expect(i.listingTerms.paymentTerms).toEqual({ businessPolicyId: "P1" });
    expect(i.listingTerms.returnTerms).toEqual({ businessPolicyId: "R1" });
    expect(i.listingTerms.bestOfferTerms).toEqual({ bestOfferEnabled: true, autoAcceptThreshold: "30.00", autoDeclineThreshold: "25.00" });
  });
  it("Check with eBay = VALIDATE (nothing is listed)", () => {
    expect((createListingInput(ITEM, { validate: true }) as any).options).toEqual({ operationMode: "VALIDATE" });
  });
  it("Best Offer amounts follow the Trading guards", () => {
    expect(bestOfferInput({ ...ITEM, bestOffer: { enabled: true, autoDecline: 40 } })).toEqual({ bestOfferEnabled: true }); // over the price -> dropped
    expect(bestOfferInput({ ...ITEM, bestOffer: { enabled: false } })).toEqual({ bestOfferEnabled: false });
    expect(bestOfferInput({ ...ITEM, bestOffer: null })).toBeNull();
  });
  it("updateListing: identifier + only what changes; needs an item number", () => {
    expect(updateListingInput({ itemId: "168888305919", title: "", descriptionHtml: "", price: 19.5 })).toEqual({
      marketplace: "EBAY_US",
      listingIdentifier: { listingId: "168888305919" },
      listingItems: { items: [{ itemTerms: { pricingTerms: { fixedPrice: "19.50" } } }] },
    });
    expect(() => updateListingInput({ title: "x", descriptionHtml: "" })).toThrow();
  });
  it("endListing reason", () => {
    expect(endListingInput("123456789")).toEqual({ listingIdentifier: { listingId: "123456789" }, endListingReason: "NOT_AVAILABLE" });
  });
});

describe("answers -> Trading result shape", () => {
  it("success, validation error, schema/permission failure", () => {
    expect(toTradingResult({ __typename: "CreateListingSuccess", listing: { listingId: "1234567890" } })).toMatchObject({ ok: true, ack: "Success", itemId: "1234567890" });
    const bad = toTradingResult({ __typename: "CreateListingValidationError", errorCode: "X", errorMessage: "invalid", violations: [{ violationCode: "LSTNG_SKU_IN_USE", violationDescription: "SKU already in use", inputPath: [] }] });
    expect(bad).toMatchObject({ ok: false, itemId: null });
    expect(bad.errors[0]).toMatchObject({ code: "LSTNG_SKU_IN_USE", long: "SKU already in use" });
    const scope = errorToTradingResult(new ModernApiError("scope", "insufficient scope", 403));
    expect(scope.ok).toBe(false);
    expect(scope.errors[0].long).toMatch(/Reconnect eBay/);
  });
  it("listingItemCallModern sends the right mutation and never reports an id for a VALIDATE", async () => {
    const calls: Array<{ q: string; v: any }> = [];
    const gql = (async (q: string, v: any) => {
      calls.push({ q, v });
      return q === CREATE_LISTING ? { createListing: { __typename: v.input.options ? "CreateListingValidationSuccess" : "CreateListingSuccess", listing: { listingId: "555555555555" } } } : { updateListing: { __typename: "UpdateListingSuccess" } };
    }) as any;
    expect((await listingItemCallModern("VerifyAddFixedPriceItem", ITEM, gql)).itemId).toBeNull();
    expect((await listingItemCallModern("AddFixedPriceItem", ITEM, gql)).itemId).toBe("555555555555");
    const rev = await listingItemCallModern("ReviseFixedPriceItem", { ...ITEM, itemId: "168888305919", forAdd: false }, gql);
    expect(rev).toMatchObject({ ok: true, itemId: "168888305919" });
    expect(calls.map((c) => c.q)).toEqual([CREATE_LISTING, CREATE_LISTING, UPDATE_LISTING]);
  });
  it("a thrown GraphQL error becomes a failed result (writes are never retried through Trading)", async () => {
    const gql = (async () => { throw new ModernApiError("schema", "Unknown field 'itemTerms'"); }) as any;
    const r = await listingItemCallModern("AddFixedPriceItem", ITEM, gql);
    expect(r.ok).toBe(false);
    expect(r.errors[0].long).toMatch(/Unknown field/);
    expect(await endListingModern("123456789", gql)).toMatchObject({ success: false });
    expect(await relistListingModern("123456789", gql)).toMatchObject({ success: false });
  });
  it("relist returns eBay's new item number", async () => {
    const gql = (async () => ({ relistListing: { __typename: "RelistListingSuccess", listingId: "777777777777" } })) as any;
    expect(await relistListingModern("123456789", gql)).toEqual({ success: true, newItemId: "777777777777" });
  });
});
