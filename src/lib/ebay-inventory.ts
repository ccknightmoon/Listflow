import { apiModeFor, readModeFor, READ_CALLS, type TradingCallName } from "@/lib/ebay-modern/mode";
import https from "node:https";
import { countEbayCall } from "@/lib/ebay-call-count";
import { getAccessToken } from "./ebay-oauth";
import { getEbayContext } from "./ebay-request-context";
import { buildPackageWeightAndSize, type PackageVariant, type ShippingMode } from "./shipping";
import { fetchAspectDefs, fetchAllowedConditions } from "./ebay-aspects";
import { conditionNote, fitTitle, listingDescriptionHtml, pickCondition } from "./item-specifics";
import { finalizeListingDescription, removeIntroFromPlainText, type DescriptionPrefs } from "./store-intro";
import { buildPublishAspects } from "./publish-aspects";

export const CONDITION_MAP: Record<string, string> = {
  "New with tags": "NEW",
  "New without tags": "NEW_OTHER",
  "Excellent used": "USED_EXCELLENT",
  "Good - minor flaws": "USED_GOOD",
  "Fair - notable flaws": "USED_ACCEPTABLE",
};

// eBay's 2025 "pre-loved clothing" condition rollout: Clothing, Shoes &
// Accessories categories (true clothing -- tops, bottoms, outerwear,
// dresses) now REJECT the older USED_GOOD / USED_ACCEPTABLE enum values
// outright ("The provided condition id is invalid for the selected
// primary category id"), even though those same values still work fine
// for non-apparel categories (jewelry, bags, general merchandise).
// Confirmed against eBay's own developer docs and seller announcements:
// apparel categories now expect PRE_OWNED_EXCELLENT / USED_EXCELLENT /
// PRE_OWNED_FAIR. USED_EXCELLENT is not a typo here -- eBay documents it
// as remapped to display as "Pre-owned - Good" for apparel, so it fills
// the MIDDLE tier, not the top one.
export const APPAREL_CONDITION_MAP: Record<string, string> = {
  "New with tags": "NEW",
  "New without tags": "NEW_OTHER",
  "Excellent used": "PRE_OWNED_EXCELLENT",
  "Good - minor flaws": "USED_EXCELLENT", // eBay displays this as "Pre-owned - Good" for apparel
  "Fair - notable flaws": "PRE_OWNED_FAIR",
};

// True "clothing" is what eBay's pre-loved-clothing change actually
// targets. Shoes, bags, jewelry and small accessories (belts, wallets,
// hats, etc) stay on the general CONDITION_MAP above -- nothing found
// this session confirms they moved onto the new apparel-only enum
// values too, and guessing wrong there risks the exact same "invalid
// condition id" failure in the other direction.
function isTrueClothing(title: string): boolean {
  const g = detectGarmentType(title);
  return g.isTop || g.isBottom || g.isOuterwear || g.isDress;
}

// Ordered list of condition values worth trying for this item, most
// likely to succeed first. For true clothing this leads with the
// apparel-specific mapping (what eBay's live category rules actually
// require) and keeps the general mapping as a second attempt -- never a
// DIFFERENT condition tier, just the other known API spelling of the
// seller's own stated condition, in case a specific leaf category
// hasn't rolled onto the new enum values yet.
export function getConditionCandidates(conditionLabel: string | null | undefined, title: string): string[] {
  const label = conditionLabel ?? "";
  const general = CONDITION_MAP[label] ?? "USED_GOOD";
  if (!isTrueClothing(title)) return [general];
  const apparel = APPAREL_CONDITION_MAP[label] ?? general;
  return apparel === general ? [apparel] : [apparel, general];
}

export function getDepartment(title: string): string {
  const lower = (title || "").toLowerCase();
  return (lower.includes("women") || lower.includes("ladies")) ? "Women" : "Men";
}

// Kept for callers that need a sync fallback (not leaf-safe — prefer getCategoryIdForTitle)
export function getCategoryId(title: string): string {
  const lower = (title || "").toLowerCase();
  if (lower.includes("women") || lower.includes("ladies")) return "15724";
  return "1059";
}

// Jewelry sub-types are checked in this order (most to least specific) so a
// title like "gold pendant necklace" lands on necklace, not a generic match.
const JEWELRY_TYPES: Array<{ re: RegExp; kind: "necklace" | "earrings" | "ring" | "bracelet" }> = [
  { re: /\b(necklaces?|pendants?|chokers?)\b/, kind: "necklace" },
  { re: /\b(earrings?|studs?)\b/, kind: "earrings" },
  { re: /\b(rings?)\b/, kind: "ring" },
  { re: /\b(bracelets?|bangles?|anklets?)\b/, kind: "bracelet" },
];

// Same idea for non-jewelry accessories — belts, wallets, hats, sunglasses,
// scarves. Checked after jewelry/bags/dresses/shoes so e.g. "backpack"
// (already a bag) or "beanie" (arguably outerwear-adjacent) don't collide.
const ACCESSORY_TYPES: Array<{ re: RegExp; kind: "belt" | "wallet" | "hat" | "sunglasses" | "scarf" }> = [
  { re: /\b(belts?)\b/, kind: "belt" },
  { re: /\b(wallets?|billfolds?|card holders?)\b/, kind: "wallet" },
  { re: /\b(hats?|caps?|beanies?|fedoras?|berets?)\b/, kind: "hat" },
  { re: /\b(sunglasses|shades)\b/, kind: "sunglasses" },
  { re: /\b(scarf|scarves|wraps?)\b/, kind: "scarf" },
];

function detectGarmentType(title: string) {
  const lower = (title || "").toLowerCase();
  const isWomens = lower.includes("women") || lower.includes("ladies");
  const isDress = /\b(dress(?:es)?|gowns?|sundress(?:es)?|maxi dress(?:es)?|midi dress(?:es)?)\b/.test(lower);
  const isBag = /\b(handbags?|purses?|totes?|clutch(?:es)?|crossbody|crossbodies|satchels?|backpacks?)\b/.test(lower);
  const jewelryMatch = JEWELRY_TYPES.find((j) => j.re.test(lower));
  const isJewelry = !isBag && !!jewelryMatch;
  const accessoryMatch = !isJewelry ? ACCESSORY_TYPES.find((a) => a.re.test(lower)) : undefined;
  const isAccessory = !isDress && !isBag && !isJewelry && !!accessoryMatch;
  const isTop = !isDress && !isBag && !isJewelry && !isAccessory && /\b(shirts?|tees?|t-shirts?|tops?|blouses?|polos?|button-ups?|button-downs?)\b/.test(lower);
  const isOuterwear = !isDress && !isBag && !isJewelry && !isAccessory && !isTop && /\b(jackets?|coats?|hoodies?|sweatshirts?|vests?|bombers?|windbreakers?|blazers?|fleeces?|puffers?|anoraks?)\b/.test(lower);
  const isBottom = !isDress && !isBag && !isJewelry && !isAccessory && !isTop && !isOuterwear && /\b(pants?|jeans?|shorts|trousers?|cargo|chinos?|leggings?|skirts?|joggers?|sweatpants?)\b/.test(lower);
  const isShoe = !isDress && !isBag && !isJewelry && !isAccessory && /\b(shoes?|boots?|sneakers?|sandals?|slippers?|loafers?|heels?|flats?)\b/.test(lower);
  return {
    isWomens, isDress, isBag, isTop, isOuterwear, isBottom, isShoe,
    isJewelry, jewelryKind: jewelryMatch?.kind,
    isAccessory, accessoryKind: accessoryMatch?.kind,
  };
}

// Builds the query sent to eBay's own category-suggestion API. Prefers the
// AI-derived item type (e.g. "Floral Midi Dress", "Leather Crossbody Bag")
// when available — that's a much stronger signal than guessing from the
// title alone, and is what actually lets eBay's suggestion engine resolve
// categories (dresses, bags, jewelry, etc.) the old fixed keyword-bucket
// approach never covered. Falls back to the title-only heuristic when no
// AI item type was determined.
function categorySuggestionQuery(title: string, itemType?: string | null): string {
  const g = detectGarmentType(title);
  const gender = g.isWomens ? "women's" : "men's";
  if (itemType && itemType.trim()) {
    return `${gender} used ${itemType.trim()}`;
  }
  if (g.isJewelry)     return `used ${g.jewelryKind} fashion jewelry`; // jewelry categories aren't gender-split on eBay
  if (g.isAccessory)   return `${gender} used ${g.accessoryKind} accessory`;
  if (g.isBag)        return `${gender} used handbag bag`;
  if (g.isDress)      return `${gender} used dress`;
  if (g.isShoe)        return `${gender} used shoe footwear`;
  if (g.isBottom)      return `${gender} used pants jeans bottoms clothing`;
  if (g.isOuterwear)   return `${gender} used jacket coat outerwear clothing`;
  return `${gender} used shirt top clothing`;
}

// Jewelry IDs are eBay's general "Fashion Jewelry" leaves — not gender-split.
// Accessory IDs are gender-split like clothing. All cross-referenced against
// multiple independent eBay category browse-page URLs (same method used for
// the dress/bag IDs below), not just the suggestion API.
const JEWELRY_CATEGORY_IDS: Record<string, string> = {
  necklace: "155101",  // Necklaces & Pendants
  earrings: "50647",   // Earrings
  ring: "67681",       // Rings
  bracelet: "261987",  // Bracelets
};
const ACCESSORY_CATEGORY_IDS: Record<string, { womens: string; mens: string }> = {
  belt:       { womens: "3003",  mens: "2993" },
  wallet:     { womens: "45258", mens: "2996" },
  hat:        { womens: "45230", mens: "52365" },
  sunglasses: { womens: "45246", mens: "79720" },
  scarf:      { womens: "45238", mens: "45238" }, // eBay doesn't split scarves by gender
};

// Hardcoded known-good eBay leaf categories that accept all standard used conditions.
// Used as a guaranteed fallback when the taxonomy API returns an unusable category
// (e.g. Fan Apparel/Collectibles, which rejects USED_GOOD for themed shirts), or
// returns nothing at all. Dress/bag IDs (63861 / 169291) were confirmed against
// eBay's live category browse pages, not just the suggestion API — worth spot
// checking against one real listing since this session had no live eBay
// credentials to test the full path end-to-end.
export function getSafeFallbackCategory(title: string): string {
  const g = detectGarmentType(title);

  if (g.isJewelry && g.jewelryKind) return JEWELRY_CATEGORY_IDS[g.jewelryKind];
  if (g.isAccessory && g.accessoryKind) {
    const ids = ACCESSORY_CATEGORY_IDS[g.accessoryKind];
    return g.isWomens ? ids.womens : ids.mens;
  }
  if (g.isBag) return "169291";      // Women's Bags & Handbags — not split by gender on eBay
  if (g.isWomens) {
    if (g.isDress)      return "63861";  // Women's Dresses
    if (g.isShoe)        return "45333"; // Women's Shoes
    if (g.isBottom)      return "11554"; // Women's Pants
    if (g.isOuterwear)   return "45672"; // Women's Jackets & Coats
    return "53159";                      // Women's Tops & Blouses
  }
  if (g.isShoe)      return "93427";   // Men's Shoes
  if (g.isBottom)    return "57989";   // Men's Pants
  if (g.isOuterwear) return "57988";   // Men's Coats & Jackets
  return "57990";                      // Men's Casual Shirts (15687 is Fan Graphic Tees — may restrict used conditions)
}

export async function getCategoryIdForTitle(title: string, itemType?: string | null): Promise<string> {
  // Ask eBay's own taxonomy suggestion API using the best query we can build.
  // Falls back to hardcoded safe IDs — never falls back to parent-only categories.
  const query = categorySuggestionQuery(title, itemType);
  try {
    const result = await inventoryRequest(
      "GET",
      `/commerce/taxonomy/v1/category_tree/0/get_category_suggestions?q=${encodeURIComponent(query)}`
    );
    if (result.status < 400) {
      type Suggestion = { category: { categoryId: string } };
      const suggestions = (result.data as { categorySuggestions?: Suggestion[] }).categorySuggestions;
      const id = suggestions?.[0]?.category?.categoryId;
      if (id) return id;
    }
  } catch {
    // fall through
  }
  return getSafeFallbackCategory(title);
}

export async function inventoryRequest(
  method: string,
  path: string,
  body?: object,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; data: Record<string, unknown>; location?: string }> {
  const token = await getAccessToken();
  return new Promise((resolve, reject) => {
    const bodyStr = body ? JSON.stringify(body) : "";
    const buf = Buffer.from(bodyStr, "utf-8");
    const headers: Record<string, string | number> = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Content-Language": "en-US",
      Accept: "application/json",
    };
    if (body) headers["Content-Length"] = buf.length;
    if (extraHeaders) Object.assign(headers, extraHeaders);

    const req = https.request(
      { hostname: "api.ebay.com", path, method, headers },
      (res) => {
        let raw = "";
        res.on("data", (c: Buffer) => { raw += c.toString(); });
        res.on("end", () => {
          // A throw here happens inside a Node event callback, not inside
          // this Promise's executor — it would NOT reject the promise, it'd
          // become an unhandled exception. So we must catch and reject
          // explicitly instead of letting JSON.parse throw bare.
          try {
            const data = raw ? JSON.parse(raw) : {};
            const loc = res.headers.location;
            resolve({ status: res.statusCode ?? 200, data, ...(typeof loc === "string" ? { location: loc } : {}) });
          } catch {
            reject(new Error(
              `eBay returned a non-JSON response (HTTP ${res.statusCode ?? "?"}): ${raw.slice(0, 300)}`
            ));
          }
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(buf);
    req.end();
  });
}

export async function upsertInventoryItem(sku: string, draft: {
  title: string | null;
  brand: string | null;
  color: string | null;
  size: string | null;
  condition: string | null;
  flaws: string | null;
  thumbnail_url: string | null;
  photo_urls?: string[] | null;
  item_type?: string | null;
  style?: string | null;
  material?: string | null;
  theme?: string | null;
  sleeve_length?: string | null;
  neckline?: string | null;
  fit?: string | null;
  pattern?: string | null;
  description?: string | null;
  vintage?: string | null;
  character?: string | null;
  character_family?: string | null;
  year_manufactured?: string | null;
  season?: string | null;
  item_specifics?: unknown;
  custom_sku?: string | null;
}, categoryId = "1059", conditionOverride?: string,
  // Kept for call-site compatibility; package details no longer depend on
  // the shipping mode (see the packageWeightAndSize note below).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _shippingMode: ShippingMode = "free",
  storeFooter?: string | null,
  packageVariant: PackageVariant = "typed",
  /** Settings → Store intro / Measurements: see photos (src/lib/store-intro.ts). */
  descPrefs?: DescriptionPrefs | null,
) {
  // Listing quality (Nov 2026): aspects = the fixed draft fields, then
  // measured waist/inseam/rise, then the AI's category fill + the seller's
  // edits (drafts.item_specifics) on top -- all snapped to eBay's allowed
  // values for THIS category. Required aspects still empty are reported so
  // the review screen flags them (nothing is invented to fill them).
  const defs = await fetchAspectDefs(categoryId);
  // Same validation as analyze time (src/lib/publish-aspects.ts): only the
  // category's own aspects, values matched to eBay's lists, garment guard,
  // duplicates removed — nothing invalid reaches eBay.
  const { aspects, missingRequired: missingRequiredAspects, measurements: ms } = buildPublishAspects(draft, defs);

  // Condition: the category's own accepted value for the seller's tier
  // (eBay Metadata API), else the known apparel/general mapping.
  const allowedConditions = conditionOverride ? null : await fetchAllowedConditions(categoryId);
  const condition = conditionOverride ?? pickCondition(draft.condition, allowedConditions) ?? getConditionCandidates(draft.condition, draft.title || "")[0];
  const isUsed = !["NEW", "NEW_OTHER"].includes(condition);

  const body: Record<string, unknown> = {
    availability: { shipToLocationAvailability: { quantity: 1 } },
    condition,
    product: {
      title: fitTitle(draft.title) || "Item",
      // The seller's own store-wide message (Settings → Store Description)
      // is appended here, at actual eBay-listing-build time, never written
      // into drafts.description itself — the item's own description stays
      // clean/reusable, and every listing always picks up whatever the
      // seller has saved as their footer right now, not a snapshot frozen
      // in at draft-save time.
      description: finalizeListingDescription(listingDescriptionHtml({ ...draft, description: removeIntroFromPlainText(draft.description, descPrefs?.storeIntro ?? null) }, aspects, ms, storeFooter, null, descPrefs?.storeIntro ?? null), descPrefs),
      aspects,
      ...(() => {
        const urls = (draft.photo_urls ?? []).filter((u) => u?.startsWith("http"));
        if (urls.length === 0 && draft.thumbnail_url?.startsWith("http")) urls.push(draft.thumbnail_url);
        return urls.length > 0 ? { imageUrls: urls.slice(0, 24) } : {};
      })(),
    },
  };

  if (isUsed) {
    body.conditionDescription = conditionNote(draft.condition, draft.flaws).slice(0, 1000);
  }

  // Package weight/size is attached in EVERY shipping mode, not just the
  // app's own "calculated" mode: a seller's "free shipping" policy in Seller
  // Hub is often a calculated-type policy, and eBay then rejects publish with
  // "Invalid <ShippingPackage>" if the item has no package declared. On
  // flat-rate policies these fields are simply unused. See
  // buildPackageWeightAndSize in src/lib/shipping.ts.
  body.packageWeightAndSize = buildPackageWeightAndSize(draft.item_type, draft.size, draft.material, packageVariant, draft.title);

  const result = await inventoryRequest("PUT", `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, body);
  return { ...result, missingRequiredAspects };
}

const MERCHANT_LOCATION_KEY = "listflow_us";

// Setting up the merchant location is a one-time, idempotent operation —
// once it exists on eBay, every later call just gets a 409 "already exists"
// back (handled below as success). But this was called unconditionally on
// EVERY "List on eBay" request, meaning every listing paid for a real
// network round trip that could never do anything after the very first one
// for a given user. Cache the "already ensured" state per user so repeat
// listings skip the call entirely; cleared when recreateMerchantLocation()
// tears the location down so the next ensure call re-verifies it.
const merchantLocationEnsured = new Set<string>();

export async function ensureMerchantLocation() {
  const ctx = getEbayContext();
  if (merchantLocationEnsured.has(ctx.userId)) return;

  const result = await inventoryRequest("POST", `/sell/inventory/v1/location/${MERCHANT_LOCATION_KEY}`, {
    location: { address: { country: "US", postalCode: "33125" } },
    locationTypes: ["WAREHOUSE"],
    merchantLocationStatus: "ENABLED",
    name: "Listflow Default",
  });
  if (result.status >= 400) {
    const errData = result.data as { errors?: Array<{ message?: string }> };
    const msg = (errData.errors?.[0]?.message ?? "").toLowerCase();
    // 409 / "already exists" is fine — location already set up
    if (!msg.includes("already") && !msg.includes("exist")) {
      throw new Error(`Merchant location setup failed (${result.status}): ${errData.errors?.[0]?.message ?? JSON.stringify(result.data)}`);
    }
  }
  merchantLocationEnsured.add(ctx.userId);
}

export async function recreateMerchantLocation() {
  const ctx = getEbayContext();
  merchantLocationEnsured.delete(ctx.userId);
  // Disable then delete (both may fail if location doesn't exist — ignore)
  await inventoryRequest("POST", `/sell/inventory/v1/location/${MERCHANT_LOCATION_KEY}/disable`, undefined);
  await inventoryRequest("DELETE", `/sell/inventory/v1/location/${MERCHANT_LOCATION_KEY}`, undefined);
  // Create fresh
  await ensureMerchantLocation();
}

// Which pre-configured eBay business policy to attach, and — for buyer-pays
// listings — the per-offer flat cost override. The "heavy" policy is a
// flat-rate "buyer pays" policy (its cost is overridable per offer, which is
// only possible on a real flat-rate service, not a Free Shipping one); the
// "free" policy is the Free Shipping policy; the "calculated" policy is
// configured on eBay's side with shipping type "Calculated" (cost varies by
// buyer location) — eBay computes the actual buyer-facing rate itself from
// the inventory item's declared weight/dimensions, so there's no per-offer
// dollar override to send for it (shippingCostOverrides only applies to
// flat-rate policies). Which policy gets used is an explicit seller choice
// (`shippingMode`), not tied to item weight at all.
//
// Phase 2: these used to be one shared set of env vars (EBAY_SHIPPING_*_ID,
// EBAY_RETURN_POLICY_ID) — every seller has their own real Business Policy
// IDs from their own eBay Seller Hub, so these now come from the current
// request's eBay connection context (set up by requireEbayConnection() +
// ebayContext.run() in the calling route), populated via Settings' policy
// pickers (/api/ebay/policies).
function buildListingPolicies(_shippingMode: ShippingMode, _shippingCost?: number) {
  // Calculated shipping only (Nov 15, 2026). The calling route resolves
  // which of the seller's real eBay policies is a CALCULATED one (see
  // src/lib/calculated-policy.ts) and puts it in the request context before
  // any offer is created; nothing else is ever attached. The parameters are
  // kept so existing call sites don't change.
  void _shippingMode;
  void _shippingCost;
  const { policies } = getEbayContext();
  if (!policies.shippingCalculatedId) {
    throw new Error("No calculated-shipping policy selected for this listing.");
  }
  return { fulfillmentPolicyId: policies.shippingCalculatedId, returnPolicyId: policies.returnPolicyId };
}

export async function updateOffer(offerId: string, price: number, categoryId: string, shippingMode: ShippingMode, shippingCost?: number) {
  return inventoryRequest("PUT", `/sell/inventory/v1/offer/${offerId}`, {
    availableQuantity: 1,
    categoryId,
    merchantLocationKey: MERCHANT_LOCATION_KEY,
    listingPolicies: buildListingPolicies(shippingMode, shippingCost),
    pricingSummary: {
      price: { value: price.toFixed(2), currency: "USD" },
    },
    listingDuration: "GTC",
  });
}

export async function createOffer(sku: string, price: number, categoryId: string, shippingMode: ShippingMode = "free", shippingCost?: number) {
  return inventoryRequest("POST", "/sell/inventory/v1/offer", {
    sku,
    marketplaceId: "EBAY_US",
    format: "FIXED_PRICE",
    availableQuantity: 1,
    categoryId,
    merchantLocationKey: MERCHANT_LOCATION_KEY,
    listingPolicies: buildListingPolicies(shippingMode, shippingCost),
    pricingSummary: {
      price: { value: price.toFixed(2), currency: "USD" },
    },
    listingDuration: "GTC",
  });
}

export async function publishOffer(offerId: string) {
  return inventoryRequest("POST", `/sell/inventory/v1/offer/${offerId}/publish`, {});
}

export async function deleteOffer(offerId: string) {
  return inventoryRequest("DELETE", `/sell/inventory/v1/offer/${offerId}`, undefined);
}

export async function deleteInventoryItem(sku: string) {
  return inventoryRequest("DELETE", `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, undefined);
}

export async function getOfferBySku(sku: string) {
  return inventoryRequest("GET", `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}`);
}

export async function getAllOffers() {
  return inventoryRequest("GET", "/sell/inventory/v1/offer?limit=200&offset=0");
}

// Makes a Trading API XML call. Returns status code and raw XML response body.
// compatLevel: the Trading API schema version to answer in. 967 stays the
// default for every existing caller; the Sales analytics feed asks for a
// newer level so OrderID comes back in the same format eBay Finances uses.
// 2027 migration: calls switched to modern (EBAY_API_MODE*, see
// src/lib/ebay-modern/mode.ts) are answered by the modern API through
// trading-shim.ts in the same Trading XML shape. Unset env = always legacy.
const SHIMMED_CALLS = new Set(["GetSellerTransactions", "GetSellerEvents", "GetUser", "GetStore", "ReviseFixedPriceItem", "EndItem", "RelistFixedPriceItem", "AddMemberMessageRTQ"]);

export async function tradingRequest(callName: string, xmlBody: string, compatLevel = "967"): Promise<{ status: number; body: string }> {
  if (!SHIMMED_CALLS.has(callName)) return legacyTradingRequest(callName, xmlBody, compatLevel);
  const call = callName as TradingCallName;
  const isRead = (READ_CALLS as readonly string[]).includes(callName);
  // Reads: legacy | shadow | auto | modern (readModeFor). Writes: legacy | modern (apiModeFor).
  if (isRead ? readModeFor(call) === "legacy" : apiModeFor(call) !== "modern") return legacyTradingRequest(callName, xmlBody, compatLevel);
  const { modernTradingCall } = await import("@/lib/ebay-modern/trading-shim");
  const legacy = () => legacyTradingRequest(callName, xmlBody, compatLevel);
  if (isRead) {
    const [{ readWithFallback }, { shimComparator }] = await Promise.all([import("@/lib/ebay-modern/fallback"), import("@/lib/ebay-modern/shim-compare")]);
    return readWithFallback(call, () => modernTradingCall(call, xmlBody), legacy, undefined, { compare: shimComparator(callName, xmlBody, compatLevel) });
  }
  // Writes: never retried through the other API. A refused/unknown request
  // comes back as a Trading-style failure the caller already knows how to show.
  try {
    return await modernTradingCall(call, xmlBody);
  } catch (e) {
    const msg = ((e as Error)?.message ?? "eBay (new API) failed").replace(/&/g, "&amp;").replace(/</g, "&lt;");
    return { status: 200, body: `<${callName}Response><Ack>Failure</Ack><Errors><ShortMessage>${msg.slice(0, 200)}</ShortMessage><LongMessage>eBay (new API): ${msg}</LongMessage><ErrorCode>MODERN</ErrorCode><SeverityCode>Error</SeverityCode></Errors></${callName}Response>` };
  }
}

/** The Trading XML call itself (always legacy; used directly by modern read fallbacks). */
export async function legacyTradingRequest(callName: string, xmlBody: string, compatLevel = "967"): Promise<{ status: number; body: string }> {
  const token = await getAccessToken();
  countEbayCall(callName);
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(xmlBody, "utf-8");
    const req = https.request(
      {
        hostname: "api.ebay.com",
        path: "/ws/api.dll",
        method: "POST",
        headers: {
          "X-EBAY-API-SITEID": "0",
          "X-EBAY-API-COMPATIBILITY-LEVEL": compatLevel,
          "X-EBAY-API-CALL-NAME": callName,
          "X-EBAY-API-IAF-TOKEN": token,
          "Content-Type": "text/xml",
          "Content-Length": buf.length,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c: Buffer) => { raw += c.toString(); });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: raw }));
      }
    );
    req.on("error", reject);
    req.write(buf);
    req.end();
  });
}

// eBay item IDs are numeric (typically 9-15 digits). Reject anything else
// before it gets interpolated into Trading API XML — both to stop XML
// injection and because a non-numeric "listing ID" can't be a real one.
const EBAY_ITEM_ID_RE = /^\d{6,15}$/;

export function isValidEbayItemId(listingId: string): boolean {
  return EBAY_ITEM_ID_RE.test(listingId);
}

// Uses Trading API EndItem to end a live listing directly by its eBay item ID.
// More reliable than SKU-based offer deletion because we always have the listing ID.
export async function endItemByListingId(listingId: string): Promise<{ success: boolean; error?: string }> {
  if (!isValidEbayItemId(listingId)) {
    return { success: false, error: `Invalid eBay item ID: "${listingId}"` };
  }
  try {
    const { body } = await tradingRequest(
      "EndItem",
      `<?xml version="1.0" encoding="utf-8"?><EndItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><EndingReason>NotAvailable</EndingReason><ItemID>${listingId}</ItemID></EndItemRequest>`
    );
    if (body.includes("<Ack>Success</Ack>") || body.includes("<Ack>Warning</Ack>")) {
      return { success: true };
    }
    const match = body.match(/<LongMessage>(.*?)<\/LongMessage>/);
    const shortMatch = body.match(/<ShortMessage>(.*?)<\/ShortMessage>/);
    return { success: false, error: match?.[1] ?? shortMatch?.[1] ?? body.slice(0, 300) };
  } catch (e) {
    return { success: false, error: (e as Error).message };
  }
}

// Uses Trading API RelistFixedPriceItem (not the plain RelistItem call --
// eBay's docs are explicit that fixed-price listings, which is all this
// app ever creates, must use the FixedPriceItem variant) to bring an
// ended, unsold listing back as a new active one. Per eBay's docs, the
// original Item.ItemID is the only field required for a same-as-before
// relist, and eBay assigns a NEW ItemID to the relisted item by default --
// so the caller needs to swap to whatever ID comes back; the old one stays
// ended. A relist with no changes is typically free.
export async function relistItemByListingId(listingId: string): Promise<{ success: boolean; newItemId?: string; error?: string }> {
  if (!isValidEbayItemId(listingId)) {
    return { success: false, error: `Invalid eBay item ID: "${listingId}"` };
  }
  try {
    const { body } = await tradingRequest(
      "RelistFixedPriceItem",
      `<?xml version="1.0" encoding="utf-8"?><RelistFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>${listingId}</ItemID></Item></RelistFixedPriceItemRequest>`
    );
    if (/<ErrorCode>21919474<\/ErrorCode>|Inventory-based listing management/i.test(body)) {
      return { success: false, error: "This listing was made with eBay's Inventory API, which can't be relisted this way. Open its draft in Listflow and tap List on eBay (or relist it in the eBay app)." };
    }
    if (body.includes("<Ack>Success</Ack>") || body.includes("<Ack>Warning</Ack>")) {
      const newItemId = body.match(/<ItemID>(.*?)<\/ItemID>/)?.[1];
      return { success: true, newItemId };
    }
    const match = body.match(/<LongMessage>(.*?)<\/LongMessage>/);
    const shortMatch = body.match(/<ShortMessage>(.*?)<\/ShortMessage>/);
    return { success: false, error: match?.[1] ?? shortMatch?.[1] ?? body.slice(0, 300) };
  } catch (e) {
    return { success: false, error: (e as Error).message };
  }
}
