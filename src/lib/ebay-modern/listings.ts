// Modern replacements for the listing READ calls (eBay GraphQL Listing API):
//   GetMyeBaySelling -> sellerListingSearch   (Active / Ended / Scheduled lists)
//   GetItem          -> sellerListings        (one listing, full detail)
// Scopes: sell.listing.read (or sell.listing).
//
// The Listing API works on listings created through Trading AND through its
// own createListing -- the same "traditional" listings Sel edits in the eBay
// app. (Its updateListing / relistListing / bulkUpdateInventory refuse
// Inventory-API listings with LSTNG_INVENTORY_LISTINGS_NOT_EDITABLE.)
//
// SCHEMA: every query here is checked against eBay's published GraphQL
// schema (specs/eBay_Graph.graphqls in github.com/eBay/listing-management-
// dotnet-sdk) on 2026-12-04; the first version guessed field names and eBay
// refused it in shadow mode. Anything that still doesn't match makes eBay
// answer with a schema error, and fallback.ts then uses the legacy call.
//
// Compat output: sellerListingSearch results are rendered as the same small
// <Item> XML blocks GetMyeBaySelling returns (ItemID, Title, prices, SKU,
// times, gallery URL), so all 14 existing readers keep working unchanged.
import { ebayGraphql, ModernApiError } from "./graphql";
import type { LiveItem } from "@/lib/ebay-item";

// PageInfoInput caps maxPageSize at 100 in eBay's schema; stay at that.
export const LISTING_SEARCH_PAGE = 100;
export const LISTING_SEARCH_MAX_PAGES = 100;

const DETAIL_FIELDS = `
  listingId
  marketplace
  sellerProduct {
    title
    description
    images { ebayImageUrl externalImageUrl order }
    aspects { name values }
    itemCondition { itemConditionId displayName conditionDescription }
    categories { primaryCategory { categoryId name } storePrimaryCategory { id } }
  }
  items { sku itemTerms { availability { quantityAvailable quantitySold } pricingTerms { fixedPrice { original { value currency } } } } }
  listingTerms { listingFormat lifecycleTerms { startAt scheduledEndAt actualEndAt listingStatus } bestOfferTerms { acceptBestOffer autoDeclineThresholdAmount { original { value } } } }
`;

const LISTING_FIELDS = `
  listingId
  sellerProduct { title images { ebayImageUrl externalImageUrl order } }
  items { sku itemTerms { availability { quantityAvailable quantitySold } pricingTerms { fixedPrice { original { value currency } } } } }
  listingTerms { listingFormat lifecycleTerms { startAt scheduledEndAt actualEndAt listingStatus } bestOfferTerms { acceptBestOffer autoDeclineThresholdAmount { original { value } } } }
`;

// sellerListingSearch takes no arguments itself: each bucket (activeListings /
// endedListings / scheduledListings) has its own searchInput, and each answers
// a union (SellerListings | SellerListingSearchInvalidInput). Checked against
// eBay's published schema (github.com/eBay/listing-management-dotnet-sdk,
// specs/eBay_Graph.graphqls) on 2026-12-04.
const SEARCH_RESULT = `
    __typename
    ... on SellerListings {
      listings { listingId listing { ${LISTING_FIELDS} } }
      pagination { nextCursor totalElements totalPages }
    }
    ... on SellerListingSearchInvalidInput { errorCode errorMessage validationErrors { errorDescription remedy } }
`;

export const SELLER_LISTING_SEARCH_ACTIVE = `query SellerListingSearchActive($searchInput: SellerActiveListingSearchInput) {
  sellerListingSearch { activeListings(searchInput: $searchInput) { ${SEARCH_RESULT} } }
}`;

export const SELLER_LISTING_SEARCH_ENDED = `query SellerListingSearchEnded($searchInput: SellerEndedListingSearchInput) {
  sellerListingSearch { endedListings(searchInput: $searchInput) { ${SEARCH_RESULT} } }
}`;

export const SELLER_LISTING_SEARCH_SCHEDULED = `query SellerListingSearchScheduled($searchInput: SellerScheduledListingSearchInput) {
  sellerListingSearch { scheduledListings(searchInput: $searchInput) { ${SEARCH_RESULT} } }
}`;

export const SELLER_LISTINGS = `query SellerListings($input: SellerListingsInput!) {
  sellerListings(input: $input) {
    __typename
    ... on ListingsSuccess {
      listings {
        __typename
        ... on ListingSuccess { listingId listing { ${DETAIL_FIELDS} } }
        ... on ListingPartialSuccess { listingId listing { ${DETAIL_FIELDS} } }
      }
    }
    ... on ListingIdsMaxLimitError { errorCode errorMessage maxAllowed }
  }
}`;

// ---- tolerant readers (eBay's output shape is checked loosely) ----
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
/** Accepts a plain array, {listings:[...]}, {nodes:[...]} or {edges:[{node}]}. */
export function listOf(v: unknown): Obj[] {
  if (Array.isArray(v)) return v.map(obj);
  const o = obj(v);
  if (Array.isArray(o.listings)) return o.listings.map(obj);
  if (Array.isArray(o.nodes)) return o.nodes.map(obj);
  if (Array.isArray(o.edges)) return o.edges.map((e) => obj(obj(e).node));
  return [];
}

export interface ModernListingSummary {
  listingId: string;
  title: string;
  sku: string | null;
  price: number | null;
  quantityAvailable: number | null;
  quantitySold: number | null;
  imageUrls: string[];
  startTime: string | null;
  endTime: string | null;
  status: string | null;
  bestOffer: boolean;
  autoDecline: number | null;
}

function images(sp: Obj): string[] {
  const list = Array.isArray(sp.images) ? sp.images.map(obj) : [];
  const sorted = [...list].sort((a, b) => (num(a.order) ?? 0) - (num(b.order) ?? 0));
  const urls = sorted.map((i) => str(i.ebayImageUrl) ?? str(i.externalImageUrl)).filter((u): u is string => !!u);
  if (urls.length) return urls;
  return Array.isArray(sp.imageUrls) ? sp.imageUrls.filter((u): u is string => typeof u === "string") : [];
}

export function summarizeListing(raw: unknown): ModernListingSummary | null {
  const l = obj(raw);
  const listingId = str(l.listingId);
  if (!listingId) return null;
  const sp = obj(l.sellerProduct);
  const item = obj(Array.isArray(l.items) ? l.items[0] : null);
  const terms = obj(item.itemTerms);
  const avail = obj(terms.availability);
  const fixed = obj(obj(obj(terms.pricingTerms).fixedPrice).original);
  const lt = obj(l.listingTerms);
  const life = obj(lt.lifecycleTerms);
  const bo = obj(lt.bestOfferTerms);
  return {
    listingId,
    title: str(sp.title) ?? "",
    sku: str(l.sku) ?? str(item.sku),
    price: num(fixed.value),
    quantityAvailable: num(avail.quantityAvailable),
    quantitySold: num(avail.quantitySold),
    imageUrls: images(sp),
    startTime: str(life.startAt),
    endTime: str(life.actualEndAt) ?? str(life.scheduledEndAt),
    status: str(life.listingStatus),
    bestOffer: bo.acceptBestOffer === true,
    autoDecline: num(obj(obj(bo.autoDeclineThresholdAmount).original).value),
  };
}

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One listing as the <Item> block GetMyeBaySelling would have returned (what toListing() reads). */
export function toCompatItemXml(l: ModernListingSummary): string {
  const tag = (t: string, v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "" : `<${t}>${xmlEsc(String(v))}</${t}>`);
  const price = l.price != null ? l.price.toFixed(2) : null;
  return [
    tag("ItemID", l.listingId),
    tag("Title", l.title),
    tag("SKU", l.sku),
    price ? `<SellingStatus>${tag("CurrentPrice", price)}${tag("QuantitySold", l.quantitySold)}</SellingStatus>` : "",
    tag("StartPrice", price),
    tag("BuyItNowPrice", price),
    tag("QuantityAvailable", l.quantityAvailable),
    l.imageUrls[0] ? `<PictureDetails>${tag("GalleryURL", l.imageUrls[0])}</PictureDetails>` : "",
    `<ListingDetails>${tag("StartTime", l.startTime)}${tag("EndTime", l.endTime)}</ListingDetails>`,
    tag("StartTime", l.startTime),
    tag("EndTime", l.endTime),
  ].join("");
}

export type ModernListType = "ActiveList" | "UnsoldList" | "ScheduledList";
const BUCKET: Record<ModernListType, "activeListings" | "endedListings" | "scheduledListings"> = {
  ActiveList: "activeListings",
  UnsoldList: "endedListings",
  ScheduledList: "scheduledListings",
};
const SEARCH_QUERY: Record<ModernListType, string> = {
  ActiveList: SELLER_LISTING_SEARCH_ACTIVE,
  UnsoldList: SELLER_LISTING_SEARCH_ENDED,
  ScheduledList: SELLER_LISTING_SEARCH_SCHEDULED,
};

/**
 * searchInput for one page of sellerListingSearch. eBay's paging: the first
 * call sends only maxPageSize; later calls send the previous page's
 * nextCursor (plus pageIndex) and no maxPageSize. Ended = last 60 days,
 * unsold (matches My eBay's Unsold).
 */
export function listingSearchInput(listType: ModernListType, cursor: string | null = null, pageIndex = 1, now = new Date()): Record<string, unknown> {
  const filters: Record<string, unknown> = { formatType: "FIXED_PRICE" };
  if (listType === "UnsoldList") filters.endAtRange = { startAt: new Date(now.getTime() - 60 * 86_400_000).toISOString(), endAt: now.toISOString() };
  const pagination = cursor ? { pageCursor: cursor, pageIndex } : { maxPageSize: LISTING_SEARCH_PAGE };
  return { filters, pagination };
}

/**
 * Pages through one bucket of sellerListingSearch with the given filters and
 * returns each listing (ListingV2 with listingId), plus eBay's total.
 */
export async function searchListingsModern(listType: ModernListType, filters: Record<string, unknown>, gql = ebayGraphql): Promise<{ listings: Obj[]; total: number | null }> {
  const listings: Obj[] = [];
  let total: number | null = null;
  let cursor: string | null = null;
  for (let page = 1; page <= LISTING_SEARCH_MAX_PAGES; page++) {
    const pagination = cursor ? { pageCursor: cursor, pageIndex: page } : { maxPageSize: LISTING_SEARCH_PAGE };
    const data = await gql<{ sellerListingSearch?: Obj }>(SEARCH_QUERY[listType], { searchInput: { filters, pagination } });
    const out = obj(obj(data.sellerListingSearch)[BUCKET[listType]]);
    if (out.__typename === "SellerListingSearchInvalidInput" || (out.errorCode && !Array.isArray(out.listings))) {
      const why = (Array.isArray(out.validationErrors) ? out.validationErrors.map((e) => str(obj(e).errorDescription)).filter(Boolean).join("; ") : "") || str(out.errorMessage) || "invalid search input";
      // Our input is wrong, not the seller's data: let the legacy call answer.
      throw new ModernApiError("schema", `sellerListingSearch ${BUCKET[listType]}: ${why}`);
    }
    // Each result is a ListingReference { listingId, listing { ... } }.
    const batch = listOf(out).map((ref) => (ref.listing ? { ...obj(ref.listing), listingId: ref.listingId ?? obj(ref.listing).listingId } : ref));
    listings.push(...batch);
    const pg = obj(out.pagination);
    total = num(pg.totalElements) ?? total;
    cursor = str(pg.nextCursor);
    if (!cursor || batch.length === 0) break;
  }
  return { listings, total };
}

/** Every listing of one list type, as GetMyeBaySelling-style <Item> blocks. */
export async function fetchAllOfListTypeModern(listType: ModernListType, gql = ebayGraphql): Promise<{ items: string[]; total: number }> {
  const { filters } = listingSearchInput(listType) as { filters: Record<string, unknown> };
  const { listings, total } = await searchListingsModern(listType, filters, gql);
  const items: string[] = [];
  for (const raw of listings) {
    const s = summarizeListing(raw);
    // Unsold = ended without a sale (My eBay's definition).
    if (s && !(listType === "UnsoldList" && (s.quantitySold ?? 0) > 0)) items.push(toCompatItemXml(s));
  }
  return { items, total: total || items.length };
}

/** sellerListings result -> the LiveItem shape GetItem's parser produces. */
export function liveItemFromSellerListing(raw: unknown): LiveItem | null {
  const s = summarizeListing(raw);
  if (!s) return null;
  const l = obj(raw);
  const sp = obj(l.sellerProduct);
  const cond = obj(sp.itemCondition);
  const cats = obj(sp.categories);
  const primary = obj(cats.primaryCategory);
  const specifics: Record<string, string[]> = {};
  for (const a of Array.isArray(sp.aspects) ? sp.aspects.map(obj) : []) {
    const name = str(a.name);
    const values = (Array.isArray(a.values) ? a.values : []).filter((v): v is string => typeof v === "string" && !!v);
    if (name && values.length) specifics[name] = values;
  }
  const status = (s.status ?? "").toUpperCase();
  const qtyAvail = s.quantityAvailable ?? 1;
  const sold = s.quantitySold ?? 0;
  return {
    itemId: s.listingId,
    title: s.title,
    descriptionHtml: str(sp.description) ?? "",
    price: s.price,
    // Trading's Quantity = total listed (available + sold).
    quantity: qtyAvail + sold,
    quantitySold: sold,
    sku: s.sku,
    conditionId: num(cond.itemConditionId) ?? num(cond.conditionId),
    conditionName: str(cond.displayName),
    conditionDescription: str(cond.conditionDescription),
    categoryId: str(primary.categoryId),
    categoryName: str(primary.name),
    specifics,
    pictures: s.imageUrls,
    storeCategoryId: str(obj(cats.storePrimaryCategory).id) ?? str(obj(cats.primaryStoreCategory).categoryId),
    // Trading's ListingStatus words, so isEndedStatus() keeps working.
    status: status === "ACTIVE" ? "Active" : status === "ENDED" || status === "COMPLETED" ? "Completed" : s.status ?? "",
    startTime: s.startTime,
    endTime: s.endTime,
    watchCount: null,
    inventoryModel: false,
    bestOfferEnabled: s.bestOffer,
    minimumBestOfferPrice: s.autoDecline && s.autoDecline > 0 ? s.autoDecline : null,
  };
}

export async function getLiveItemModern(itemId: string, gql = ebayGraphql): Promise<LiveItem | { error: string }> {
  const data = await gql<{ sellerListings?: Obj }>(SELLER_LISTINGS, { input: { listings: [{ listingId: itemId }] } });
  const out = obj(data.sellerListings);
  if (out.__typename === "ListingIdsMaxLimitError") throw new ModernApiError("schema", str(out.errorMessage) ?? "Too many listing IDs");
  // ListingsSuccess.listings = [ListingSuccess | ListingPartialSuccess { listingId, listing }]
  const ref = listOf(out)[0] ?? {};
  const raw = ref.listing ? { ...obj(ref.listing), listingId: ref.listingId ?? obj(ref.listing).listingId } : ref;
  const item = liveItemFromSellerListing(raw);
  // Thrown (not returned) so the legacy call gets a chance while it exists.
  if (!item) throw new ModernApiError("business", "eBay didn't return this listing.");
  return item;
}
