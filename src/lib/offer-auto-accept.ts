// Best Offer auto-accept (plan item 23). The seller picks one percent of the
// asking price (e.g. 90%); an offer at or above it is accepted by eBay at
// once. Never at or below the floor (eBay requires floor < auto-accept <
// price), never at or above the price. Pure + tested.
// Local copy: trading-listing.ts uses node:crypto, and this file is also used in the browser.
const xmlEscape = (v: string) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export const AUTO_ACCEPT_MIN_PCT = 70;
export const AUTO_ACCEPT_MAX_PCT = 98;
export const AUTO_ACCEPT_RECOMMENDED_PCT = 90;

export function isValidAutoAcceptPct(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= AUTO_ACCEPT_MIN_PCT && v <= AUTO_ACCEPT_MAX_PCT;
}

/** Auto-accept price for a listing, or null when it can't sit between floor and price. */
export function autoAcceptFor(price: unknown, floor: unknown, pct: number | null | undefined): number | null {
  const p = Number(price);
  if (!isValidAutoAcceptPct(pct) || !Number.isFinite(p) || p <= 0) return null;
  const v = Math.floor(p * pct) / 100; // round down to the cent
  const f = floor == null || floor === "" ? null : Number(floor);
  if (f != null && Number.isFinite(f) && Math.round(v * 100) <= Math.round(f * 100)) return null;
  if (Math.round(v * 100) >= Math.round(p * 100) || v < 0.99) return null;
  return v;
}

/** eBay refusing a price change because the auto-accept price would be at/above it. */
export const AUTO_ACCEPT_ERROR = /auto.?accept/i;

/** Set (or with null, remove) a live listing's auto-accept price. */
export function reviseAutoAcceptXml(listingId: string, value: number | null): string {
  const id = `<ItemID>${xmlEscape(listingId)}</ItemID>`;
  const body = value == null
    ? `<Item>${id}</Item><DeletedField>Item.ListingDetails.BestOfferAutoAcceptPrice</DeletedField>`
    : `<Item>${id}<ListingDetails><BestOfferAutoAcceptPrice currencyID="USD">${value.toFixed(2)}</BestOfferAutoAcceptPrice></ListingDetails></Item>`;
  return `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents">${body}</ReviseFixedPriceItemRequest>`;
}

/**
 * After a price drop eBay refused because of the auto-accept: keep the same
 * share of the price under the new price (ratio from the old numbers), else
 * remove it. Returns the new value, or null to remove.
 */
export function autoAcceptAfterDrop(oldPrice: number, oldAutoAccept: number, newPrice: number, floor: number | null): number | null {
  if (!(oldPrice > 0) || !(oldAutoAccept > 0) || !(newPrice > 0)) return null;
  const ratio = Math.min(0.98, oldAutoAccept / oldPrice);
  const v = Math.floor(newPrice * ratio * 100) / 100;
  if (Math.round(v * 100) >= Math.round(newPrice * 100) || v < 0.99) return null;
  if (floor != null && Math.round(v * 100) <= Math.round(floor * 100)) return null;
  return v;
}
