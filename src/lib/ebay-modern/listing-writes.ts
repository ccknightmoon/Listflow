// Modern replacements for the listing WRITE calls (eBay GraphQL Listing API):
//   AddFixedPriceItem        -> createListing
//   VerifyAddFixedPriceItem  -> createListing with options.operationMode VALIDATE (nothing is listed)
//   ReviseFixedPriceItem     -> updateListing (arrays such as photos/specifics are FULL replacements)
//   RelistFixedPriceItem     -> relistListing (eBay gives the relisted item a new id)
//   EndItem                  -> endListing (needs endListingReason)
// Scope: sell.listing. Never Inventory API, never bulkMigrateListing (those
// make listings that can't be edited in the eBay app; MIGRATION-EBAY-2027.md).
//
// Off unless BOTH EBAY_API_MODE_<CALL>=modern (per call; the global switch
// never moves writes) AND EBAY_MODERN_WRITES=1 -- see mode.ts. A failed
// write is never retried through the other API.
//
// SCHEMA: field names and input shapes are checked against eBay's published
// GraphQL schema (schema/eBay_Graph.graphqls, see schema-check.test.ts) as of
// 2026-12-04; the first version guessed several names from the docs pages.
// The first real step of the test plan is still a VALIDATE call (no listing
// is made), since the schema can't check eBay's business rules.
//
// Results are returned in the Trading result shape (TradingResult) so the
// existing publish / retry / link code (trading-publish.ts) is unchanged.
import { ebayGraphql, ModernApiError } from "./graphql";
import type { TradingItemInput, TradingResult, TradingError } from "@/lib/trading-listing";

export type ListingWriteCall = "AddFixedPriceItem" | "VerifyAddFixedPriceItem" | "ReviseFixedPriceItem";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
/** eBay's Decimal scalar: a string such as "19.99". */
const dec = (v: number) => v.toFixed(2);

const VIOLATIONS = `errorCode errorMessage violations { violationCode violationDescription inputPath }`;

const RESULT_FIELDS = `
    __typename
    ... on CreateListingSuccess { listing { listingId } }
    ... on CreateListingValidationSuccess { listing { listingId } }
    ... on CreateListingValidationError { ${VIOLATIONS} }
`;

export const CREATE_LISTING = `mutation CreateListing($input: CreateListingInput!) {
  createListing(input: $input) { ${RESULT_FIELDS} }
}`;

export const UPDATE_LISTING = `mutation UpdateListing($input: UpdateListingInput!) {
  updateListing(input: $input) {
    __typename
    ... on UpdateListingSuccess { listing { listingId } }
    ... on UpdateListingValidationSuccess { listing { listingId } }
    ... on UpdateListingValidationError { ${VIOLATIONS} }
  }
}`;

export const END_LISTING = `mutation EndListing($input: EndListingInput!) {
  endListing(input: $input) {
    __typename
    ... on EndListingSuccess { listing { listingId } }
    ... on EndListingValidationError { ${VIOLATIONS} }
  }
}`;

export const RELIST_LISTING = `mutation RelistListing($input: RelistListingInput!) {
  relistListing(input: $input) {
    __typename
    ... on RelistListingSuccess { listing { listingId } }
    ... on RelistListingValidationSuccess { listing { listingId } }
    ... on RelistListingValidationError { ${VIOLATIONS} }
  }
}`;

/** product block shared by create + update (only the fields the item carries). */
export function productInput(i: TradingItemInput): Obj {
  const p: Obj = {};
  if (i.title) p.title = i.title.slice(0, 80);
  if (i.descriptionHtml) p.description = i.descriptionHtml;
  const categories: Obj = {};
  if (i.categoryId) categories.primaryCategoryId = i.categoryId;
  if (i.storeCategoryId) categories.storePrimaryCategoryId = i.storeCategoryId;
  if (Object.keys(categories).length) p.categories = categories;
  if (i.pictureUrls?.length) p.imageUrls = i.pictureUrls.slice(0, 24);
  if (i.conditionId) {
    const c: Obj = { conditionId: String(i.conditionId) };
    if (i.conditionDescription && i.conditionId >= 2000) c.conditionDescription = i.conditionDescription.slice(0, 1000);
    p.itemCondition = c;
  }
  if (i.aspects) {
    const aspects = Object.entries(i.aspects)
      .filter(([n, vs]) => n.trim() && vs.some((v) => v.trim()))
      .map(([name, vs]) => ({ name: name.slice(0, 65), values: vs.filter((v) => v.trim()).map((v) => v.slice(0, 65)) }));
    if (aspects.length) p.aspects = aspects;
  }
  return p;
}

function itemsInput(i: TradingItemInput): Obj | null {
  if (i.price === undefined && i.quantity === undefined) return null;
  const itemTerms: Obj = {};
  if (i.quantity !== undefined) itemTerms.availability = { quantityAvailable: Math.max(0, Math.floor(i.quantity)) };
  if (i.price !== undefined) itemTerms.pricingTerms = { fixedPrice: dec(i.price) };
  const item: Obj = { itemTerms };
  if (i.sku) item.sku = i.sku.slice(0, 50);
  return { items: [item] };
}

/** Best Offer with the same guards as the Trading builder (amounts under the price, decline < accept). */
export function bestOfferInput(i: TradingItemInput): Obj | null {
  if (!i.bestOffer) return null;
  if (!i.bestOffer.enabled) return { bestOfferEnabled: false };
  const price = i.price;
  const okUnder = (v: number | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && (price === undefined || v < price);
  const out: Obj = { bestOfferEnabled: true };
  if (okUnder(i.bestOffer.autoAccept)) out.autoAcceptThreshold = dec(i.bestOffer.autoAccept);
  if (okUnder(i.bestOffer.autoDecline) && (!okUnder(i.bestOffer.autoAccept) || i.bestOffer.autoDecline < i.bestOffer.autoAccept)) {
    out.autoDeclineThreshold = dec(i.bestOffer.autoDecline);
  }
  return out;
}

/** Listflow's package types (shipping.ts) -> eBay's ListingPackageType enum. Unknown ones are left out. */
const PACKAGE_TYPES: Record<string, string> = {
  PACKAGE_THICK_ENVELOPE: "PACKAGE_THICK_ENVELOPE",
  PARCEL_OR_PADDED_ENVELOPE: "PARCEL_OR_PADDED_ENVELOPE",
  MAILING_BOX: "MAILING_BOXES",
  MAILING_BOXES: "MAILING_BOXES",
  LETTER: "LETTER",
  LARGE_ENVELOPE: "LARGE_ENVELOPE",
  PADDED_BAGS: "PADDED_BAGS",
  TOUGH_BAGS: "TOUGH_BAGS",
  USPS_FLAT_RATE_ENVELOPE: "USPS_FLAT_RATE_ENVELOPE",
  USPS_LARGE_PACK: "USPS_LARGE_PACK",
  EXTRA_LARGE_PACK: "EXTRA_LARGE_PACK",
  VERY_LARGE_PACK: "VERY_LARGE_PACK",
  BULKY_GOODS: "BULKY_GOODS",
};

/** Package weight/size (packageSpecifications): same rounding as Trading (whole inches, at least 1; oz rounded up, as lb + oz). */
export function packageInput(i: TradingItemInput): Obj | null {
  if (!i.package) return null;
  const p = i.package;
  const oz = Math.max(1, Math.ceil(p.weightOz));
  const out: Obj = {
    measurementSystem: "ENGLISH",
    packageWeight: { majorUnit: Math.floor(oz / 16), minorUnit: oz % 16 },
    packageDimensions: { length: Math.max(1, Math.round(p.lengthIn)), width: Math.max(1, Math.round(p.widthIn)), height: Math.max(1, Math.round(p.heightIn)) },
  };
  const type = p.packageType ? PACKAGE_TYPES[p.packageType] : undefined;
  if (type) out.packageType = type;
  return out;
}

/** createListing input. validate = the "Check with eBay" dry run (nothing is listed). */
export function createListingInput(i: TradingItemInput, opts: { validate: boolean }): Obj {
  const listingTerms: Obj = {
    listingFormat: "FIXED_PRICE",
    // Trading's FixedPriceItem default: Good 'Til Cancelled.
    lifecycleTerms: { listingDurationInDays: "GTC", ...(i.scheduleTime ? { scheduledToStartAt: i.scheduleTime } : {}) },
    itemLocation: { country: "US", ...(i.postalCode ? { postalCode: i.postalCode } : {}) },
  };
  const fulfillment: Obj = {};
  if (i.policies) {
    fulfillment.shippingTerms = { businessPolicy: { businessPolicyId: i.policies.shippingProfileId } };
    if (i.policies.paymentProfileId) listingTerms.paymentTerms = { businessPolicyId: i.policies.paymentProfileId };
    if (i.policies.returnProfileId) listingTerms.returnTerms = { businessPolicyId: i.policies.returnProfileId };
  }
  const pkg = packageInput(i);
  if (pkg) fulfillment.packageSpecifications = pkg;
  if (Object.keys(fulfillment).length) listingTerms.fulfillmentTerms = fulfillment;
  const bo = bestOfferInput(i);
  if (bo) listingTerms.bestOfferTerms = bo;
  const item: Obj = {
    itemTerms: {
      availability: { quantityAvailable: Math.max(0, Math.floor(i.quantity ?? 1)) },
      pricingTerms: { fixedPrice: dec(i.price ?? 0) },
    },
  };
  // SKU goes on the item (eBay's Custom label). Not as the listing-level sku:
  // Listflow's SKUs are labels that may repeat, so no SKU-based tracking.
  if (i.sku) item.sku = i.sku.slice(0, 50);
  const input: Obj = {
    marketplace: "EBAY_US",
    product: productInput(i),
    listingTerms,
    listingItems: { items: [item] },
    // Same 32-hex duplicate guard as Trading's UUID: a retried publish of the
    // same draft round can't create a second listing. Required by eBay.
    idempotencyKey: (i.uuid ?? cryptoRandomHex()).toLowerCase(),
  };
  if (opts.validate) input.options = { operationMode: "VALIDATE" };
  return input;
}

function cryptoRandomHex(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, "");
}

/** updateListing input: only what the item carries (Listflow always sends full photo/specific lists). */
export function updateListingInput(i: TradingItemInput): Obj {
  if (!i.itemId) throw new ModernApiError("business", "updateListing needs the eBay item number");
  const input: Obj = { marketplace: "EBAY_US", listingIdentifier: { listingId: i.itemId } };
  const product = productInput(i);
  if (Object.keys(product).length) input.product = product;
  const items = itemsInput(i);
  if (items) input.listingItems = items;
  const listingTerms: Obj = {};
  const bo = bestOfferInput(i);
  if (bo) listingTerms.bestOfferTerms = bo;
  const pkg = packageInput(i);
  if (pkg) listingTerms.fulfillmentTerms = { packageSpecifications: pkg };
  if (Object.keys(listingTerms).length) input.listingTerms = listingTerms;
  return input;
}

/** EndItem's NotAvailable -> the Listing API reason enum. */
export function endListingInput(listingId: string, reason: "NOT_AVAILABLE" | "ERROR_IN_LISTING" | "ERROR_IN_PRICE" | "LOST" = "NOT_AVAILABLE"): Obj {
  return { listingIdentifier: { listingId }, endListingReason: reason };
}

export function relistListingInput(listingId: string): Obj {
  return { marketplace: "EBAY_US", listingIdentifier: { listingId } };
}

/** Any of the mutation answers -> TradingResult (what the publish code reads). */
export function toTradingResult(payload: unknown): TradingResult {
  const r = obj(payload);
  const type = str(r.__typename) ?? "";
  const violations = (Array.isArray(r.violations) ? r.violations : []).map(obj);
  const errors: TradingError[] = violations.map((v) => {
    const msg = str(v.violationDescription) ?? str(v.message) ?? "";
    const where = Array.isArray(v.inputPath) && v.inputPath.length ? ` (${v.inputPath.join(".")})` : "";
    return { code: str(v.violationCode) ?? str(v.code) ?? "", severity: "Error", short: msg || "eBay rejected the listing", long: msg + where, params: [] };
  });
  if (!errors.length && str(r.errorMessage)) errors.push({ code: str(r.errorCode) ?? "", severity: "Error", short: str(r.errorMessage)!, long: str(r.errorMessage)!, params: [] });
  const failed = /Error$/.test(type) || errors.length > 0;
  return {
    ack: failed ? "Failure" : "Success",
    ok: !failed,
    itemId: failed ? null : str(obj(r.listing).listingId) ?? str(r.listingId),
    errors: failed && !errors.length ? [{ code: "", severity: "Error", short: `eBay answered ${type || "nothing"}`, long: "", params: [] }] : errors,
    warnings: [],
    feesTotal: null,
    startTime: null,
  };
}

/** A GraphQL failure (schema, permission, outage) as a failed TradingResult, so the UI shows eBay's words. */
export function errorToTradingResult(e: unknown): TradingResult {
  const kind = e instanceof ModernApiError ? e.kind : "error";
  const msg = (e as Error)?.message ?? String(e);
  const hint = kind === "scope" || kind === "auth" ? " Reconnect eBay (Settings → eBay) to grant the new listing permission." : "";
  return {
    ack: "Failure",
    ok: false,
    itemId: null,
    errors: [{ code: `MODERN_${kind.toUpperCase()}`, severity: "Error", short: `eBay (new API): ${msg}${hint}`, long: `eBay (new API): ${msg}${hint}`, params: [] }],
    warnings: [],
    feesTotal: null,
    startTime: null,
  };
}

type Gql = typeof ebayGraphql;

/** Drop-in for tradingItemCall() when the call is switched to modern. */
export async function listingItemCallModern(call: ListingWriteCall, item: TradingItemInput, gql: Gql = ebayGraphql): Promise<TradingResult> {
  try {
    if (call === "ReviseFixedPriceItem") {
      const data = await gql<{ updateListing?: unknown }>(UPDATE_LISTING, { input: updateListingInput(item) });
      const r = toTradingResult(data.updateListing);
      return r.ok && !r.itemId ? { ...r, itemId: item.itemId ?? null } : r;
    }
    const data = await gql<{ createListing?: unknown }>(CREATE_LISTING, { input: createListingInput(item, { validate: call === "VerifyAddFixedPriceItem" }) });
    const r = toTradingResult(data.createListing);
    // A validation pass doesn't make a listing; never report an id for it.
    return call === "VerifyAddFixedPriceItem" ? { ...r, itemId: null } : r;
  } catch (e) {
    return errorToTradingResult(e);
  }
}

export async function endListingModern(listingId: string, gql: Gql = ebayGraphql): Promise<{ success: boolean; error?: string }> {
  try {
    const data = await gql<{ endListing?: unknown }>(END_LISTING, { input: endListingInput(listingId) });
    const r = toTradingResult(data.endListing);
    return r.ok ? { success: true } : { success: false, error: r.errors.map((e) => e.long || e.short).join(" · ") };
  } catch (e) {
    return { success: false, error: errorToTradingResult(e).errors[0].short };
  }
}

export async function relistListingModern(listingId: string, gql: Gql = ebayGraphql): Promise<{ success: boolean; newItemId?: string; error?: string }> {
  try {
    const data = await gql<{ relistListing?: unknown }>(RELIST_LISTING, { input: relistListingInput(listingId) });
    const r = toTradingResult(data.relistListing);
    return r.ok ? { success: true, newItemId: r.itemId ?? undefined } : { success: false, error: r.errors.map((e) => e.long || e.short).join(" · ") };
  } catch (e) {
    return { success: false, error: errorToTradingResult(e).errors[0].short };
  }
}

/** Price / quantity / store-category-only revise (price editor, price-drop ladder, store shelf). */
export async function reviseFieldsModern(
  listingId: string,
  fields: { price?: number; quantity?: number; storeCategoryId?: string },
  gql: Gql = ebayGraphql,
): Promise<{ success: boolean; error?: string }> {
  const item: TradingItemInput = { itemId: listingId, title: "", descriptionHtml: "", price: fields.price, quantity: fields.quantity, storeCategoryId: fields.storeCategoryId ?? null };
  const r = await listingItemCallModern("ReviseFixedPriceItem", item, gql);
  return r.ok ? { success: true } : { success: false, error: r.errors.map((e) => e.long || e.short).join(" · ") };
}
