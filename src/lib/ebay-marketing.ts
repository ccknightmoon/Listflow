// eBay Marketing API helpers (Phase 2): markdown sales and promoted
// listings. Request builders are pure (tested); the senders need the
// seller's sell.marketing permission ("Reconnect eBay to unlock").
//
// Request shapes follow eBay's Marketing API reference
// (item_price_markdown, ad_campaign, bulk_create_ads_by_listing_id).
// They could not be exercised against live eBay during development (no
// writes allowed) -- the env switches stay off until Sel has tried one in
// Seller Hub. See NOTES.md.
import { promotionIdFromLocation } from "@/lib/repeat-coupon";
import { inventoryRequest } from "@/lib/ebay-inventory";

const MARKET = { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" };
export const MAX_MARKDOWN_LISTINGS = 500;
export const MARKDOWN_DAYS = 14;
export const CAMPAIGN_NAME = "Listflow - promoted listings";
export const MIN_AD_RATE = 2;
export const MAX_AD_RATE = 20;

export function buildMarkdownPromotion(o: { name: string; percent: number; listingIds: string[]; imageUrl: string; start: Date; days?: number }) {
  if (!Number.isInteger(o.percent) || o.percent < 5 || o.percent > 80) throw new Error("Markdown % must be 5–80.");
  if (!o.listingIds.length || o.listingIds.length > MAX_MARKDOWN_LISTINGS) throw new Error("1–500 listings per sale.");
  const end = new Date(o.start.getTime() + (o.days ?? MARKDOWN_DAYS) * 86_400_000);
  return {
    name: o.name.slice(0, 90),
    marketplaceId: "EBAY_US",
    promotionStatus: "SCHEDULED",
    startDate: o.start.toISOString(),
    endDate: end.toISOString(),
    promotionImageUrl: o.imageUrl,
    applyFreeShipping: false,
    autoSelectFutureInventory: false,
    blockPriceIncreaseInItemRevision: true,
    selectedInventoryDiscounts: [
      {
        discountBenefit: { percentageOffItem: String(o.percent) },
        inventoryCriterion: { inventoryCriterionType: "INVENTORY_BY_VALUE", listingIds: o.listingIds },
        ruleOrder: 1,
      },
    ],
  };
}

export function buildCampaign(adRate: number, start: Date) {
  return {
    campaignName: CAMPAIGN_NAME,
    marketplaceId: "EBAY_US",
    startDate: start.toISOString(),
    fundingStrategy: { fundingModel: "COST_PER_SALE", bidPercentage: adRate.toFixed(1) },
  };
}

export function buildAdsByListingId(listingIds: string[], adRate: number) {
  return { requests: listingIds.slice(0, 500).map((listingId) => ({ listingId, bidPercentage: adRate.toFixed(1) })) };
}

export function isValidAdRate(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= MIN_AD_RATE && v <= MAX_AD_RATE && Math.round(v * 10) === v * 10;
}

/** What the ad costs if the item sells through the ad (eBay charges on the total incl. shipping). */
export function adFeeFor(total: number, adRate: number): number {
  return Math.round(total * adRate) / 100;
}

function errorOf(data: Record<string, unknown>, status: number): string {
  const e = (data as { errors?: Array<{ message?: string; longMessage?: string }> }).errors?.[0];
  return e?.longMessage ?? e?.message ?? `eBay answered ${status}`;
}

export async function createMarkdownSale(body: ReturnType<typeof buildMarkdownPromotion>): Promise<{ ok: boolean; error?: string }> {
  const { status, data } = await inventoryRequest("POST", "/sell/marketing/v1/item_price_markdown", body, MARKET);
  return status < 300 ? { ok: true } : { ok: false, error: errorOf(data, status) };
}

/** The Listflow campaign id, creating it if needed. */
export async function ensureCampaign(adRate: number, known: string | null): Promise<{ id: string | null; error?: string }> {
  if (known) return { id: known };
  const found = await inventoryRequest("GET", `/sell/marketing/v1/ad_campaign/get_campaign_by_name?campaign_name=${encodeURIComponent(CAMPAIGN_NAME)}`, undefined, MARKET);
  const fid = (found.data as { campaignId?: string }).campaignId;
  if (found.status < 300 && fid) return { id: fid };
  const created = await inventoryRequest("POST", "/sell/marketing/v1/ad_campaign", buildCampaign(adRate, new Date()), MARKET);
  if (created.status >= 300) return { id: null, error: errorOf(created.data, created.status) };
  const again = await inventoryRequest("GET", `/sell/marketing/v1/ad_campaign/get_campaign_by_name?campaign_name=${encodeURIComponent(CAMPAIGN_NAME)}`, undefined, MARKET);
  return { id: (again.data as { campaignId?: string }).campaignId ?? null };
}

export async function addAds(campaignId: string, listingIds: string[], adRate: number): Promise<{ added: number; error?: string }> {
  if (!/^[\w-]{1,64}$/.test(campaignId)) return { added: 0, error: "bad campaign id" };
  const { status, data } = await inventoryRequest("POST", `/sell/marketing/v1/ad_campaign/${campaignId}/bulk_create_ads_by_listing_id`, buildAdsByListingId(listingIds, adRate), MARKET);
  if (status >= 300 && status !== 207) return { added: 0, error: errorOf(data, status) };
  const responses = (data as { responses?: Array<{ statusCode?: number }> }).responses ?? [];
  return { added: responses.filter((r) => (r.statusCode ?? 0) < 300).length };
}

/** Takes listings out of the ad campaign (Undo for Promoted listings). Ids eBay says aren't in it count as removed. */
export async function removeAds(campaignId: string, listingIds: string[]): Promise<{ removed: string[]; failed: Array<{ listingId: string; error: string }>; error?: string }> {
  if (!/^[\w-]{1,64}$/.test(campaignId)) return { removed: [], failed: [], error: "bad campaign id" };
  const ids = listingIds.filter((x) => /^\d{9,19}$/.test(x)).slice(0, 500);
  if (!ids.length) return { removed: [], failed: [] };
  const { status, data } = await inventoryRequest("POST", `/sell/marketing/v1/ad_campaign/${campaignId}/bulk_delete_ads_by_listing_id`, { requests: ids.map((listingId) => ({ listingId })) }, MARKET);
  if (status >= 300 && status !== 207) return { removed: [], failed: [], error: errorOf(data, status) };
  const removed: string[] = [];
  const failed: Array<{ listingId: string; error: string }> = [];
  for (const r of (data as { responses?: Array<{ listingId?: string; statusCode?: number; errors?: Array<{ message?: string; errorId?: number }> }> }).responses ?? []) {
    const id = String(r.listingId ?? "");
    const msg = r.errors?.[0]?.message ?? "";
    if ((r.statusCode ?? 0) < 300 || /not found|does not exist|no ad/i.test(msg)) removed.push(id);
    else failed.push({ listingId: id, error: msg || `eBay error ${r.statusCode}` });
  }
  return { removed, failed };
}

// ---- Volume pricing (review item 21) --------------------------------------
// eBay's own "Buy 2, save X%" multi-buy discount, store-wide
// (item_promotion, VOLUME_DISCOUNT, INVENTORY_ANY). Replaces messaging past
// buyers (eBay's rules forbid unsolicited sales messages); buyers see a
// badge on every listing. Shape per eBay's "Volume pricing discounts" guide:
// tier 1 = qty 1 at 0%, then qty 2 and 3 (optionally 4), each deeper.
export const VOLUME_DISCOUNT_NAME = "Listflow - buy more, save";
export const VOLUME_DISCOUNT_DAYS = 90;
export const RECOMMENDED_VOLUME_TIERS = [10, 15] as const;

/** Tiers for qty 2, 3 (and optionally 4): each 5-80% and deeper than the last. */
export function validVolumeTiers(t: unknown): t is number[] {
  if (!Array.isArray(t) || t.length < 2 || t.length > 3) return false;
  let prev = 0;
  for (const x of t) {
    if (typeof x !== "number" || !Number.isInteger(x) || x < 5 || x > 80 || x <= prev) return false;
    prev = x;
  }
  return true;
}

export function buildVolumeDiscount(tiers: number[], start: Date, days = VOLUME_DISCOUNT_DAYS) {
  const end = new Date(start.getTime() + days * 86_400_000);
  return {
    name: VOLUME_DISCOUNT_NAME,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    marketplaceId: "EBAY_US",
    promotionStatus: "SCHEDULED",
    promotionType: "VOLUME_DISCOUNT",
    applyDiscountToSingleItemOnly: false,
    inventoryCriterion: { inventoryCriterionType: "INVENTORY_ANY" },
    discountRules: [
      { discountSpecification: { minQuantity: 1 }, discountBenefit: { percentageOffOrder: "0" }, ruleOrder: 1 },
      ...tiers.map((p, i) => ({ discountSpecification: { minQuantity: i + 2 }, discountBenefit: { percentageOffOrder: String(p) }, ruleOrder: i + 2 })),
    ],
  };
}

export async function createVolumeDiscount(body: ReturnType<typeof buildVolumeDiscount>): Promise<{ ok: boolean; error?: string }> {
  const { status, data } = await inventoryRequest("POST", "/sell/marketing/v1/item_promotion", body, MARKET);
  return status < 300 ? { ok: true } : { ok: false, error: errorOf(data, status) };
}

export async function createCodedCoupon(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; promotionId?: string | null; errorIds?: number[] }> {
  const { status, data, location } = await inventoryRequest("POST", "/sell/marketing/v1/item_promotion", body, MARKET);
  if (status < 300) return { ok: true, promotionId: promotionIdFromLocation(location) };
  const errs = (data as { errors?: Array<{ errorId?: number }> }).errors;
  return { ok: false, error: errorOf(data, status), errorIds: Array.isArray(errs) ? errs.map((e) => Number(e.errorId)).filter(Number.isFinite) : [] };
}

/** Finds the coupon's promotion id by its code (when the id wasn't saved). */
export async function findCouponPromotionId(code: string): Promise<string | null> {
  const { status, data } = await inventoryRequest("GET", `/sell/marketing/v1/promotion?marketplace_id=EBAY_US&promotion_type=CODED_COUPON&limit=200`, undefined, MARKET);
  if (status >= 300) return null;
  const list = (data as { promotions?: Array<{ promotionId?: string; promotionHref?: string; couponConfiguration?: { couponCode?: string }; name?: string }> }).promotions ?? [];
  const hit = list.find((p) => p.couponConfiguration?.couponCode?.toUpperCase() === code.toUpperCase());
  return hit ? (hit.promotionId ?? promotionIdFromLocation(hit.promotionHref)) : null;
}

/**
 * Stops a coded coupon on eBay. A coupon that hasn't started can be deleted;
 * a running one can't, so it is paused (eBay: a paused code stops working).
 */
export async function endCodedCoupon(promotionId: string): Promise<{ ok: boolean; how?: "deleted" | "paused"; error?: string }> {
  // eBay's promotion paths take "<id>@<marketplace>".
  const id = promotionId.includes("@") ? promotionId : `${promotionId}@EBAY_US`;
  if (!/^[A-Za-z0-9@_.-]{1,90}$/.test(id)) return { ok: false, error: "Bad promotion id" };
  const del = await inventoryRequest("DELETE", `/sell/marketing/v1/item_promotion/${id}`, undefined, MARKET);
  if (del.status < 300 || del.status === 404) return { ok: true, how: "deleted" };
  const pause = await inventoryRequest("POST", `/sell/marketing/v1/promotion/${id}/pause`, undefined, MARKET);
  if (pause.status < 300) return { ok: true, how: "paused" };
  return { ok: false, error: errorOf(pause.data, pause.status) };
}
