// Change a live listing's price (shared by the automatic price-drop ladder).
// Same two paths as /api/ebay/update-price: Trading ReviseFixedPriceItem,
// or the Inventory API offer for listings made with it (error 21919474).
import { tradingRequest, isValidEbayItemId } from "@/lib/ebay-inventory";
import { isInventoryModelResponse, updateInventoryListingPrice } from "@/lib/legacy-inventory";
import { MIN_PRICE } from "@/lib/price-floor";

export async function reviseListingPrice(listingId: string, price: number, sku?: string | null): Promise<{ ok: boolean; error?: string }> {
  if (!isValidEbayItemId(listingId)) return { ok: false, error: "Invalid eBay listing ID" };
  if (!Number.isFinite(price) || price < MIN_PRICE) return { ok: false, error: "Price below eBay's minimum" };
  const r = await tradingRequest(
    "ReviseFixedPriceItem",
    `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>${listingId}</ItemID><StartPrice>${price.toFixed(2)}</StartPrice></Item></ReviseFixedPriceItemRequest>`,
  );
  if (isInventoryModelResponse(r.body)) {
    const inv = await updateInventoryListingPrice(listingId, price, sku ?? null);
    return inv.success ? { ok: true } : { ok: false, error: inv.error };
  }
  if (r.body.includes("<Ack>Success</Ack>") || r.body.includes("<Ack>Warning</Ack>")) return { ok: true };
  const msg = r.body.match(/<LongMessage>([\s\S]*?)<\/LongMessage>/)?.[1]?.trim() || r.body.match(/<ShortMessage>([\s\S]*?)<\/ShortMessage>/)?.[1]?.trim() || "eBay update failed";
  return { ok: false, error: msg };
}
