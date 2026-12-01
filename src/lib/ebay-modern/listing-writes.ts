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
// VERIFY BEFORE TURNING ON. Field names follow eBay's Listing API reference
// anchors (createlistinginput.marketplace / idempotencyKey / sku / options,
// createlistingproductinput.title / description / categories / imageUrls /
// itemCondition / aspects, createlistingitemsinput.items, ...termsinput
// .listingFormat / itemLocation / paymentTerms / returnTerms,
// fulfillmenttermsinput.shippingTerms, updatelistinginput.listingIdentifier,
// endlistinginput.endListingReason) checked 2026-12-01. Nested names that
// eBay's pages don't spell out (price/quantity inside items, package
// weight/size, best-offer amounts, schedule time) mirror the shape the
// read queries return. The first real step of the test plan is a VALIDATE
// call (no listing is made): eBay answers a wrong field name with a schema
// error, which shows up here as a failed check with the exact message.
//
// Results are returned in the Trading result shape (TradingResult) so the
// existing publish / retry / link code (trading-publish.ts) is unchanged.
import { ebayGraphql, ModernApiError } from "./graphql";
import type { TradingItemInput, TradingResult, TradingError } from "@/lib/trading-listing";

export type ListingWriteCall = "AddFixedPriceItem" | "VerifyAddFixedPriceItem" | "ReviseFixedPriceItem";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const money = (v: number) => ({ value: v.toFixed(2), currency: "USD" });

const RESULT_FIELDS = `
    __typename
    ... on CreateListingSuccess { listingId }
    ... on CreateListingValidationSuccess { listingId }
    ... on CreateListingValidationError { violations { code message } }
`;

export const CREATE_LISTING = `mutation CreateListing($input: CreateListingInput!) {
  createListing(input: $input) { ${RESULT_FIELDS} }
}`;

export const UPDATE_LISTING = `mutation UpdateListing($input: UpdateListingInput!) {
  updateListing(input: $input) {
    __typename
    ... on UpdateListingSuccess { listingId }
    ... on UpdateListingValidationError { violations { code message } }
  }
}`;

export const END_LISTING = `mutation EndListing($input: EndListingInput!) {
  endListing(input: $input) {
    __typename
    ... on EndListingSuccess { listingId }
    ... on EndListingValidationError { violations { code message } }
  }
}`;

export const RELIST_LISTING = `mutation RelistListing($input: RelistListingInput!) {
  relistListing(input: $input) {
    __typename
    ... on RelistListingSuccess { listingId }
    ... on RelistListingValidationError { violations { code message } }
  }
}`;

/** product block shared by create + update (only the fields the item carries). */
export function productInput(i: TradingItemInput): Obj {
  const p: Obj = {};
  if (i.title) p.title = i.title.slice(0, 80);
  if (i.descriptionHtml) p.description = i.descriptionHtml;
  const categories: Obj = {};
  if (i.categoryId) categories.primaryCategory = { categoryId: i.categoryId };
  if (i.storeCategoryId) categories.primaryStoreCategory = { categoryId: i.storeCategoryId };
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
  if (i.quantity !== undefined) itemTerms.availability = { quantity: Math.max(0, Math.floor(i.quantity)) };
  if (i.price !== undefined) itemTerms.pricingTerms = { fixedPrice: money(i.price) };
  const item: Obj = { itemTerms };
  if (i.sku) item.sku = i.sku.slice(0, 50);
  return { items: [item] };
}

/** Best Offer with the same guards as the Trading builder (amounts under the price, decline < accept). */
export function bestOfferInput(i: TradingItemInput): Obj | null {
  if (!i.bestOffer) return null;
  if (!i.bestOffer.enabled) return { acceptBestOffer: false };
  const price = i.price;
  const okUnder = (v: number | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && (price === undefined || v < price);
  const out: Obj = { acceptBestOffer: true };
  if (okUnder(i.bestOffer.autoAccept)) out.autoAcceptThresholdAmount = money(i.bestOffer.autoAccept);
  if (okUnder(i.bestOffer.autoDecline) && (!okUnder(i.bestOffer.autoAccept) || i.bestOffer.autoDecline < i.bestOffer.autoAccept)) {
    out.autoDeclineThresholdAmount = money(i.bestOffer.autoDecline);
  }
  return out;
}

/** Package weight/size: same rounding as Trading (whole inches, at least 1; oz rounded up). */
export function packageInput(i: TradingItemInput): Obj | null {
  if (!i.package) return null;
  const p = i.package;
  const out: Obj = {
    weight: { value: Math.max(1, Math.ceil(p.weightOz)), unit: "OUNCE" },
    dimensions: { length: Math.max(1, Math.round(p.lengthIn)), width: Math.max(1, Math.round(p.widthIn)), height: Math.max(1, Math.round(p.heightIn)), unit: "INCH" },
  };
  if (p.packageType) out.packageType = p.packageType;
  return out;
}

/** createListing input. validate = the "Check with eBay" dry run (nothing is listed). */
export function createListingInput(i: TradingItemInput, opts: { validate: boolean }): Obj {
  const listingTerms: Obj = { listingFormat: "FIXED_PRICE" };
  if (i.scheduleTime) listingTerms.lifecycleTerms = { scheduledStartAt: i.scheduleTime };
  listingTerms.itemLocation = { country: "US", ...(i.postalCode ? { postalCode: i.postalCode } : {}) };
  if (i.policies) {
    const fulfillment: Obj = { shippingTerms: { shippingPolicyId: i.policies.shippingProfileId } };
    const pkg = packageInput(i);
    if (pkg) fulfillment.packageTerms = pkg;
    listingTerms.fulfillmentTerms = fulfillment;
    if (i.policies.paymentProfileId) listingTerms.paymentTerms = { paymentPolicyId: i.policies.paymentProfileId };
    if (i.policies.returnProfileId) listingTerms.returnTerms = { returnPolicyId: i.policies.returnProfileId };
  } else {
    const pkg = packageInput(i);
    if (pkg) listingTerms.fulfillmentTerms = { packageTerms: pkg };
  }
  const bo = bestOfferInput(i);
  if (bo) listingTerms.bestOfferTerms = bo;
  const input: Obj = {
    marketplace: "EBAY_US",
    product: productInput(i),
    listingTerms,
  };
  const items = itemsInput(i);
  if (items) input.listingItems = items;
  if (i.sku) input.sku = i.sku.slice(0, 50);
  // Trading's default is tracking by item number (SKUs are just labels and may
  // repeat, e.g. imported listings). eBay's listing-creation guide: the
  // Listing API tracks by SKU unless inventoryTrackingBySku is false.
  input.inventoryTrackingBySku = false;
  // Same 32-hex duplicate guard as Trading's UUID: a retried publish of the
  // same draft round can't create a second listing.
  if (i.uuid) input.idempotencyKey = i.uuid.toLowerCase();
  if (opts.validate) input.options = { operationMode: "VALIDATE" };
  return input;
}

/** updateListing input: only what the item carries (Listflow always sends full photo/specific lists). */
export function updateListingInput(i: TradingItemInput): Obj {
  if (!i.itemId) throw new ModernApiError("business", "updateListing needs the eBay item number");
  const input: Obj = { listingIdentifier: { listingId: i.itemId } };
  const product = productInput(i);
  if (Object.keys(product).length) input.product = product;
  const items = itemsInput(i);
  if (items) input.listingItems = items;
  const listingTerms: Obj = {};
  const bo = bestOfferInput(i);
  if (bo) listingTerms.bestOfferTerms = bo;
  const pkg = packageInput(i);
  if (pkg) listingTerms.fulfillmentTerms = { packageTerms: pkg };
  if (Object.keys(listingTerms).length) input.listingTerms = listingTerms;
  return input;
}

/** EndItem's NotAvailable -> the Listing API reason enum. */
export function endListingInput(listingId: string, reason: "NOT_AVAILABLE" | "INCORRECT" | "LOST_OR_BROKEN" | "OTHER_LISTING_ERROR" = "NOT_AVAILABLE"): Obj {
  return { listingIdentifier: { listingId }, endListingReason: reason };
}

export function relistListingInput(listingId: string): Obj {
  return { listingIdentifier: { listingId } };
}

/** Any of the mutation answers -> TradingResult (what the publish code reads). */
export function toTradingResult(payload: unknown): TradingResult {
  const r = obj(payload);
  const type = str(r.__typename) ?? "";
  const violations = (Array.isArray(r.violations) ? r.violations : []).map(obj);
  const errors: TradingError[] = violations.map((v) => ({
    code: str(v.code) ?? "",
    severity: "Error",
    short: str(v.message) ?? "eBay rejected the listing",
    long: str(v.message) ?? "",
    params: [],
  }));
  const failed = /Error$/.test(type) || errors.length > 0;
  return {
    ack: failed ? "Failure" : "Success",
    ok: !failed,
    itemId: failed ? null : str(r.listingId),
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
