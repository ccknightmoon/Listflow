// Every GraphQL query/mutation we send, and the inputs we build for them,
// checked against eBay's published schema (schema/README.md). eBay's server
// has no introspection, so this is the only way to catch a wrong field name
// before eBay refuses it in production.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildSchema, parse, validate, getVariableValues, type OperationDefinitionNode } from "graphql";
import { SELLER_LISTING_SEARCH_ACTIVE, SELLER_LISTING_SEARCH_ENDED, SELLER_LISTING_SEARCH_SCHEDULED, SELLER_LISTINGS, listingSearchInput } from "./listings";
import { CREATE_LISTING, UPDATE_LISTING, END_LISTING, RELIST_LISTING, createListingInput, updateListingInput, endListingInput, relistListingInput } from "./listing-writes";
import type { TradingItemInput } from "@/lib/trading-listing";

const schema = buildSchema(fs.readFileSync(path.join(__dirname, "schema", "eBay_Graph.graphqls"), "utf8"), { assumeValidSDL: true });

function errorsFor(query: string, variables?: Record<string, unknown>): string[] {
  const doc = parse(query);
  const errs = validate(schema, doc).map((e) => e.message);
  if (variables) {
    const op = doc.definitions.find((d): d is OperationDefinitionNode => d.kind === "OperationDefinition")!;
    const r = getVariableValues(schema, op.variableDefinitions ?? [], variables);
    if (r.errors) errs.push(...r.errors.map((e) => e.message));
  }
  return errs;
}

const full: TradingItemInput = {
  title: "Vintage Nike Windbreaker Jacket Mens L",
  descriptionHtml: "<p>Great shape.</p>",
  categoryId: "57988",
  conditionId: 3000,
  conditionDescription: "Light wear on cuffs",
  aspects: { Brand: ["Nike"], Size: ["L"] },
  pictureUrls: ["https://i.ebayimg.com/images/g/a/s-l1600.jpg"],
  price: 49.99,
  quantity: 1,
  sku: "1749",
  uuid: "0123456789ABCDEF0123456789ABCDEF",
  policies: { shippingProfileId: "111", returnProfileId: "222", paymentProfileId: "333" },
  package: { weightOz: 17.2, lengthIn: 12, widthIn: 10, heightIn: 3, packageType: "PackageThickEnvelope" } as TradingItemInput["package"],
  storeCategoryId: "444",
  postalCode: "33125",
  scheduleTime: "2027-01-05T15:00:00.000Z",
  bestOffer: { enabled: true, autoDecline: 35, autoAccept: 45 },
};

describe("eBay GraphQL schema check", () => {
  it("listing search queries + inputs", () => {
    const now = new Date("2026-12-04T00:00:00Z");
    expect(errorsFor(SELLER_LISTING_SEARCH_ACTIVE, { searchInput: listingSearchInput("ActiveList", null, 1, now) })).toEqual([]);
    expect(errorsFor(SELLER_LISTING_SEARCH_ENDED, { searchInput: listingSearchInput("UnsoldList", null, 1, now) })).toEqual([]);
    expect(errorsFor(SELLER_LISTING_SEARCH_SCHEDULED, { searchInput: listingSearchInput("ScheduledList", "abc", 2, now) })).toEqual([]);
    expect(errorsFor(SELLER_LISTING_SEARCH_ENDED, { searchInput: { filters: { modifiedAtRange: { startAt: now.toISOString(), endAt: now.toISOString() } } } })).toEqual([]);
  });

  it("single listing query + input", () => {
    expect(errorsFor(SELLER_LISTINGS, { input: { listings: [{ listingId: "168847362256" }] } })).toEqual([]);
  });

  it("createListing (real and validate-only)", () => {
    expect(errorsFor(CREATE_LISTING, { input: createListingInput(full, { validate: false }) })).toEqual([]);
    expect(errorsFor(CREATE_LISTING, { input: createListingInput({ title: "x", descriptionHtml: "y", price: 5 }, { validate: true }) })).toEqual([]);
  });

  it("updateListing (full and price-only)", () => {
    expect(errorsFor(UPDATE_LISTING, { input: updateListingInput({ ...full, itemId: "168847362256" }) })).toEqual([]);
    expect(errorsFor(UPDATE_LISTING, { input: updateListingInput({ itemId: "168847362256", title: "", descriptionHtml: "", price: 12 }) })).toEqual([]);
  });

  it("endListing + relistListing", () => {
    expect(errorsFor(END_LISTING, { input: endListingInput("168847362256") })).toEqual([]);
    expect(errorsFor(RELIST_LISTING, { input: relistListingInput("168847362256") })).toEqual([]);
  });
});
