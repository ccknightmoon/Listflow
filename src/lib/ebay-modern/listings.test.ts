import { describe, it, expect, vi } from "vitest";
import { summarizeListing, toCompatItemXml, fetchAllOfListTypeModern, liveItemFromSellerListing, getLiveItemModern, listingSearchInput, listOf, LISTING_SEARCH_PAGE, SELLER_LISTING_SEARCH, SELLER_LISTINGS } from "./listings";
import { toListing } from "@/lib/ebay-listings";
import { liveItemHash } from "@/lib/ebay-item";

const listing = (id: string, over: Record<string, unknown> = {}) => ({
  listingId: id,
  sku: "1740",
  sellerProduct: {
    title: "Nike Hoodie <Men's> & More",
    description: "<p>Soft</p>",
    images: [{ ebayImageUrl: "https://i.ebayimg.com/b.jpg", order: 2 }, { ebayImageUrl: "https://i.ebayimg.com/a.jpg", order: 1 }],
    aspects: [{ name: "Brand", values: ["Nike"] }, { name: "Size", values: ["L"] }, { name: "Empty", values: [] }],
    itemCondition: { conditionId: "3000", conditionDescription: "Small mark" },
    categories: { primaryCategory: { categoryId: "155183", name: "Hoodies & Sweatshirts" }, primaryStoreCategory: { categoryId: "42" } },
  },
  items: [{ sku: "1740", itemTerms: { availability: { quantityAvailable: 1, quantitySold: 0 }, pricingTerms: { fixedPrice: { original: { value: "34.99", currency: "USD" } } } } }],
  listingTerms: { lifecycleTerms: { startAt: "2026-10-01T10:00:00.000Z", scheduledEndAt: null, listingStatus: "ACTIVE" }, bestOfferTerms: { acceptBestOffer: true, autoDeclineThresholdAmount: { original: { value: "25.00" } } } },
  ...over,
});

describe("GraphQL documents", () => {
  it("only use variables (eBay rejects inline inputs)", () => {
    for (const q of [SELLER_LISTING_SEARCH, SELLER_LISTINGS]) {
      expect(q).toMatch(/\(\$input: [A-Za-z]+!\)/);
      expect(q).toMatch(/\(input: \$input\)/);
      expect(q).not.toMatch(/listingId:\s*"/);
    }
  });
});

describe("sellerListingSearch -> GetMyeBaySelling-style items", () => {
  it("existing readers (toListing) see the same fields", () => {
    const s = summarizeListing(listing("256000000001"))!;
    const l = toListing(toCompatItemXml(s), "active");
    expect(l).toMatchObject({ listingId: "256000000001", title: "Nike Hoodie <Men's> & More", price: 34.99, sku: "1740", startTime: "2026-10-01T10:00:00.000Z", thumbnail: "https://i.ebayimg.com/a.jpg" });
  });
  it("accepts arrays, {listings}, {nodes} and {edges}", () => {
    expect(listOf([{ a: 1 }])).toHaveLength(1);
    expect(listOf({ listings: [{}, {}] })).toHaveLength(2);
    expect(listOf({ nodes: [{}] })).toHaveLength(1);
    expect(listOf({ edges: [{ node: { listingId: "1" } }] })[0]).toEqual({ listingId: "1" });
    expect(listOf(null)).toEqual([]);
  });
  it("pages until a short page and skips sold items in Unsold", async () => {
    const full = Array.from({ length: LISTING_SEARCH_PAGE }, (_, i) => listing(String(256000000000 + i)));
    const gql = vi.fn()
      .mockResolvedValueOnce({ sellerListingSearch: { total: LISTING_SEARCH_PAGE + 1, activeListings: full } })
      .mockResolvedValueOnce({ sellerListingSearch: { activeListings: [listing("256999999999")] } });
    const r = await fetchAllOfListTypeModern("ActiveList", gql as never);
    expect(r.items).toHaveLength(LISTING_SEARCH_PAGE + 1);
    expect(r.total).toBe(LISTING_SEARCH_PAGE + 1);
    expect(gql.mock.calls[1][1]).toEqual({ input: expect.objectContaining({ pagination: { limit: LISTING_SEARCH_PAGE, offset: LISTING_SEARCH_PAGE } }) });

    const sold = listing("256000000002", { items: [{ itemTerms: { availability: { quantityAvailable: 0, quantitySold: 1 } } }] });
    const gql2 = vi.fn().mockResolvedValue({ sellerListingSearch: { endedListings: [listing("256000000003"), sold] } });
    expect((await fetchAllOfListTypeModern("UnsoldList", gql2 as never)).items).toHaveLength(1);
  });
  it("unsold search is limited to recently ended listings", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(listingSearchInput("UnsoldList", 1, now)).toMatchObject({ filter: { endAtRange: { to: now.toISOString() } } });
    expect(listingSearchInput("ActiveList", 1, now)).not.toHaveProperty("filter.endAtRange");
  });
});

describe("sellerListings -> LiveItem (GetItem replacement)", () => {
  it("maps every field import/two-way sync uses", () => {
    const li = liveItemFromSellerListing(listing("256000000001"))!;
    expect(li).toMatchObject({
      itemId: "256000000001", title: "Nike Hoodie <Men's> & More", descriptionHtml: "<p>Soft</p>", price: 34.99, quantity: 1, quantitySold: 0,
      sku: "1740", conditionId: 3000, conditionDescription: "Small mark", categoryId: "155183", categoryName: "Hoodies & Sweatshirts",
      specifics: { Brand: ["Nike"], Size: ["L"] }, pictures: ["https://i.ebayimg.com/a.jpg", "https://i.ebayimg.com/b.jpg"],
      storeCategoryId: "42", status: "Active", bestOfferEnabled: true, minimumBestOfferPrice: 25, inventoryModel: false,
    });
    expect(liveItemHash(li)).toMatch(/^[0-9a-f]{32}$/);
  });
  it("ended listings read as Completed (isEndedStatus keeps working)", () => {
    const li = liveItemFromSellerListing(listing("1", { listingTerms: { lifecycleTerms: { listingStatus: "ENDED", actualEndAt: "2026-11-01T00:00:00Z" } } }))!;
    expect(li.status).toBe("Completed");
    expect(li.endTime).toBe("2026-11-01T00:00:00Z");
  });
  it("throws (so legacy gets a turn) when eBay returns nothing", async () => {
    await expect(getLiveItemModern("256000000001", (async () => ({ sellerListings: { listings: [] } })) as never)).rejects.toThrow();
    const ok = await getLiveItemModern("256000000001", (async () => ({ sellerListings: { listings: [listing("256000000001")] } })) as never);
    expect("itemId" in ok && ok.itemId).toBe("256000000001");
  });
});
