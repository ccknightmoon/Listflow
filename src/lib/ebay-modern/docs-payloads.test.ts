// Payload shapes taken from eBay's own documentation (checked 2026-12-01):
// "Using eBay GraphQL APIs" (errors[].extensions, categories APPLICATION /
// BUSINESS / REQUEST; inputs only through variables; required headers), the
// Modern APIs Migration Guide (type/field anchors of the Listing API:
// SellerActiveListingSearchInput.pagination/filter, SellerListingInput.listingId,
// createListing options VALIDATE, endListing endListingReason, TransactionID ->
// orderLineItemId), the Fulfillment getOrders order fields and the REST error
// container ({errors:[{errorId, domain, category, message, longMessage}]}).
import { describe, it, expect, vi } from "vitest";
import { classifyGraphqlFailure } from "./graphql";
import { SELLER_LISTING_SEARCH_ACTIVE, SELLER_LISTINGS, listingSearchInput } from "./listings";
import { createListingInput, endListingInput, CREATE_LISTING } from "./listing-writes";
import { compatTransactionsFromOrder, modernTradingCall } from "./trading-shim";
import { shimComparator } from "./shim-compare";

describe("GraphQL error format (eBay guide example)", () => {
  const err = (category: string, message: string) => [{ message, locations: [{ line: 2, column: 3 }], path: ["sellerListingSearch"], extensions: { code: 190001, domain: "API_LISTING", category, remedy: "", parameters: [] } }];
  it("REQUEST errors about the query = schema (our field names), APPLICATION = eBay's side (transient), BUSINESS = rule", () => {
    expect(classifyGraphqlFailure(200, err("REQUEST", "Validation error (FieldUndefined@[sellerListingSearch/foo]) : Field 'foo' in type 'SellerListingSearchOutput' is undefined"))?.kind).toBe("schema");
    expect(classifyGraphqlFailure(200, err("APPLICATION", "Internal error. Please try again."))?.kind).toBe("http");
    expect(classifyGraphqlFailure(200, err("BUSINESS", "The listing has ended."))?.kind).toBe("business");
    expect(classifyGraphqlFailure(200, err("REQUEST", "Too many requests"))?.kind).toBe("rate");
  });
});

// Exact names are checked against eBay's schema in schema-check.test.ts; these pin the shapes.
describe("Listing API names from eBay's schema", () => {
  it("search: per-bucket searchInput with filters + maxPageSize", () => {
    expect(SELLER_LISTING_SEARCH_ACTIVE).toContain("activeListings(searchInput: $searchInput)");
    const i = listingSearchInput("UnsoldList", null, 1, new Date("2026-12-01T00:00:00Z")) as { filters: Record<string, unknown>; pagination: Record<string, number> };
    expect(i.filters).toMatchObject({ formatType: "FIXED_PRICE", endAtRange: { startAt: "2026-10-02T00:00:00.000Z", endAt: "2026-12-01T00:00:00.000Z" } });
    expect(i.pagination).toEqual({ maxPageSize: 100 });
  });
  it("one listing uses SellerListingsInput.listings[].listingId", () => {
    expect(SELLER_LISTINGS).toContain("$input: SellerListingsInput!");
  });
  it("createListing: marketplace, VALIDATE option, idempotency key, SKU on the item, GTC", () => {
    expect(CREATE_LISTING).toContain("createListing(input: $input)");
    const input = createListingInput({ title: "Nike Hoodie", descriptionHtml: "<p>x</p>", price: 34.99, quantity: 1, sku: "1750", uuid: "ABCDEF0123456789ABCDEF0123456789", categoryId: "155183", pictureUrls: ["https://i.ebayimg.com/a.jpg"], conditionId: 3000 } as never, { validate: true });
    expect(input).toMatchObject({ marketplace: "EBAY_US", options: { operationMode: "VALIDATE" }, idempotencyKey: "abcdef0123456789abcdef0123456789", listingItems: { items: [{ sku: "1750", itemTerms: { availability: { quantityAvailable: 1 }, pricingTerms: { fixedPrice: "34.99" } } }] }, listingTerms: { lifecycleTerms: { listingDurationInDays: "GTC" } } });
    expect(input).not.toHaveProperty("sku");
    expect(createListingInput({ title: "x", descriptionHtml: "" } as never, { validate: false })).not.toHaveProperty("options");
  });
  it("endListing needs listingIdentifier + endListingReason", () => {
    expect(endListingInput("256000000001")).toEqual({ listingIdentifier: { listingId: "256000000001" }, endListingReason: "NOT_AVAILABLE" });
  });
});

// Shape of a Fulfillment getOrders order (two line items in one order, eBay docs field names).
const twoLineOrder = {
  orderId: "01-12345-67890",
  legacyOrderId: "01-12345-67890",
  creationDate: "2026-11-29T15:04:05.000Z",
  lastModifiedDate: "2026-11-29T16:00:00.000Z",
  orderFulfillmentStatus: "NOT_STARTED",
  orderPaymentStatus: "PAID",
  cancelStatus: { cancelState: "NONE_REQUESTED", cancelRequests: [] },
  buyer: { username: "j***n", taxAddress: { stateOrProvince: "FL", postalCode: "33125", countryCode: "US" } },
  paymentSummary: { totalDueSeller: { value: "60.00", currency: "USD" }, payments: [{ paymentMethod: "EBAY", paymentDate: "2026-11-29T15:05:00.000Z", paymentStatus: "PAID", amount: { value: "66.42", currency: "USD" } }] },
  lineItems: [
    { lineItemId: "10061229583217", legacyItemId: "256000000001", sku: "1749", title: "Nike Hoodie", quantity: 1, lineItemCost: { value: "30.00", currency: "USD" }, deliveryCost: { shippingCost: { value: "5.00", currency: "USD" } }, ebayCollectAndRemitTaxes: [{ taxType: "STATE_SALES_TAX", amount: { value: "2.10", currency: "USD" } }], lineItemFulfillmentStatus: "NOT_STARTED" },
    { lineItemId: "10061229583218", legacyItemId: "256000000002", sku: "1750", title: "DMB Tee", quantity: 2, lineItemCost: { value: "30.00", currency: "USD" }, deliveryCost: { shippingCost: { value: "0.00", currency: "USD" } }, lineItemFulfillmentStatus: "FULFILLED" },
  ],
};

describe("Fulfillment order -> GetSellerTransactions shape", () => {
  it("a multi-line order: one <Transaction> per line, orderLineItemId stands in for TransactionID", () => {
    const tx = compatTransactionsFromOrder(twoLineOrder);
    expect(tx).toHaveLength(2);
    expect(tx[0]).toContain("<TransactionID>10061229583217</TransactionID>");
    expect(tx[0]).toContain("<TransactionPrice>30.00</TransactionPrice>");
    expect(tx[0]).toContain("<ActualShippingCost>5.00</ActualShippingCost>");
    expect(tx[0]).toContain("<TotalTaxAmount>2.10</TotalTaxAmount>");
    expect(tx[0]).toContain("<PaidTime>2026-11-29T15:05:00.000Z</PaidTime>");
    expect(tx[1]).toContain("<TransactionPrice>15.00</TransactionPrice>");
    expect(tx[1]).toContain("<ShippedTime>2026-11-29T16:00:00.000Z</ShippedTime>");
  });
});

describe("REST error container on sendMessage", () => {
  it("eBay's longMessage reaches the seller as a Trading-style failure", async () => {
    const rest = vi.fn(async () => ({ status: 400, data: { errors: [{ errorId: 355001, domain: "API_MESSAGE", category: "REQUEST", message: "Invalid conversation", longMessage: "The conversation id is invalid." }] } }));
    const r = await modernTradingCall("AddMemberMessageRTQ", "<AddMemberMessageRTQRequest><ItemID>256000000001</ItemID><MemberMessage><Body>Hi</Body><ParentMessageID>c-1</ParentMessageID></MemberMessage></AddMemberMessageRTQRequest>", { rest, gql: vi.fn() as never });
    expect(r.body).toContain("<Ack>Failure</Ack>");
    expect(r.body).toContain("The conversation id is invalid.");
  });
});

describe("shim comparators (shadow mode)", () => {
  const ok = (inner: string) => ({ status: 200, body: `<R><Ack>Success</Ack>${inner}</R>` });
  it("store categories: same ids and names = clean; a renamed shelf = diff", () => {
    const c = shimComparator("GetStore", "<GetStoreRequest/>", "967")!;
    const a = ok("<Store><CustomCategories><CustomCategory><CategoryID>1</CategoryID><Name>Tees</Name></CustomCategory></CustomCategories></Store>");
    const b = ok("<Store><CustomCategories><CustomCategory><CategoryID>1</CategoryID><Name>T-Shirts</Name></CustomCategory></CustomCategories></Store>");
    expect(c(a, a)?.mismatches).toEqual([]);
    expect(c(a, b)?.mismatches[0]).toMatchObject({ field: "name" });
  });
  it("sales: later pages or multi-page answers aren't compared", () => {
    const c = shimComparator("GetSellerTransactions", "<PageNumber>2</PageNumber>", "967")!;
    expect(c(ok(""), ok(""))).toBeNull();
    const c1 = shimComparator("GetSellerTransactions", "<PageNumber>1</PageNumber>", "967")!;
    expect(c1(ok("<PaginationResult><TotalNumberOfPages>3</TotalNumberOfPages></PaginationResult>"), ok(""))).toBeNull();
    expect(c1(ok("<TransactionArray></TransactionArray>"), ok("<TransactionArray></TransactionArray>"))).not.toBeNull();
  });
  it("a failed legacy answer isn't compared", () => {
    expect(shimComparator("GetUser", "", "967")!({ status: 200, body: "<Ack>Failure</Ack>" }, ok("<User><UserID>x</UserID></User>"))).toBeNull();
  });
  it("calls with no comparator", () => expect(shimComparator("EndItem", "", "967")).toBeUndefined());
});
