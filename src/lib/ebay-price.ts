// Change a live listing's price. Shared by /api/ebay/update-price (single
// and bulk price changes, Undo) and the automatic price-drop ladder.
//
// Price-only first: Trading ReviseInventoryStatus changes just price/quantity
// and does not re-check the whole listing. ReviseFixedPriceItem re-validates
// every item specific and package detail, so a bulk price drop failed on old
// listings with values eBay has since retired ("Regular" Size Type, "ASK US"
// shoe size, package girth) -- Dec 4 2026, 9 of 535.
// Fallbacks: listings made with the Inventory API (error 21919474) go through
// their offer; anything else ReviseInventoryStatus refuses (e.g. a variation
// listing that needs a SKU) is retried once with ReviseFixedPriceItem.
import { tradingRequest, isValidEbayItemId } from "@/lib/ebay-inventory";
import { isInventoryModelResponse, updateInventoryListingPrice } from "@/lib/legacy-inventory";
import { parseTradingResponse } from "@/lib/trading-listing";
import { decodeEntities } from "@/lib/html-entities";
import { MIN_PRICE } from "@/lib/price-floor";

export interface PriceResult { ok: boolean; error?: string; method?: "status" | "revise" | "inventory" }

export function reviseInventoryStatusXml(listingId: string, price: number): string {
  return `<?xml version="1.0" encoding="utf-8"?><ReviseInventoryStatusRequest xmlns="urn:ebay:apis:eBLBaseComponents"><InventoryStatus><ItemID>${listingId}</ItemID><StartPrice>${price.toFixed(2)}</StartPrice></InventoryStatus></ReviseInventoryStatusRequest>`;
}

export function reviseFixedPriceXml(listingId: string, price: number): string {
  return `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>${listingId}</ItemID><StartPrice>${price.toFixed(2)}</StartPrice></Item></ReviseFixedPriceItemRequest>`;
}

/** eBay's message, decoded ("&quot;Regular&quot;" -> "Regular") and, for listing-detail errors, with what to do. */
export function priceErrorMessage(xml: string): string {
  const r = parseTradingResponse(xml);
  const e = r.errors[0];
  const raw = decodeEntities(e?.long || e?.short || "").replace(/\s+/g, " ").trim();
  if (!raw) return "eBay didn't accept the price.";
  if (/is not a valid|item specific|ShippableUnit|package (girth|length|weight|dimension)/i.test(raw)) {
    return `eBay wants a detail on this listing fixed before it can change: ${raw} Fix it with "Edit on eBay", then retry.`;
  }
  return raw;
}

const accepted = (xml: string) => parseTradingResponse(xml).ok;

/** Best Offer floor only (auto-decline below it); null turns Best Offer off. */
export function reviseFloorXml(listingId: string, floor: number | null): string {
  const inner = floor == null
    ? `<BestOfferDetails><BestOfferEnabled>false</BestOfferEnabled></BestOfferDetails>`
    : `<ListingDetails><MinimumBestOfferPrice currencyID="USD">${floor.toFixed(2)}</MinimumBestOfferPrice></ListingDetails>`;
  return `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>${listingId}</ItemID>${inner}</Item></ReviseFixedPriceItemRequest>`;
}

/**
 * After a price drop moved the floor (it was at/above the new price): put the
 * new floor on eBay too, so offers aren't all auto-declined. Best-effort: the
 * draft row keeps the new floor either way and the next Update sends it.
 */
export async function reviseListingFloor(listingId: string, floor: number | null): Promise<boolean> {
  if (!isValidEbayItemId(listingId)) return false;
  try {
    return accepted((await tradingRequest("ReviseFixedPriceItem", reviseFloorXml(listingId, floor))).body);
  } catch {
    return false;
  }
}

export async function reviseListingPrice(listingId: string, price: number, sku?: string | null): Promise<PriceResult> {
  if (!isValidEbayItemId(listingId)) return { ok: false, error: "Invalid eBay listing ID" };
  if (!Number.isFinite(price) || price < MIN_PRICE) return { ok: false, error: "Price below eBay's minimum" };

  const status = await tradingRequest("ReviseInventoryStatus", reviseInventoryStatusXml(listingId, price));
  if (accepted(status.body)) return { ok: true, method: "status" };

  const inventory = async (): Promise<PriceResult> => {
    const inv = await updateInventoryListingPrice(listingId, price, sku ?? null);
    return inv.success ? { ok: true, method: "inventory" } : { ok: false, error: inv.error };
  };
  if (isInventoryModelResponse(status.body)) return inventory();

  const full = await tradingRequest("ReviseFixedPriceItem", reviseFixedPriceXml(listingId, price));
  if (isInventoryModelResponse(full.body)) return inventory();
  if (accepted(full.body)) return { ok: true, method: "revise" };
  return { ok: false, error: priceErrorMessage(full.body) };
}
