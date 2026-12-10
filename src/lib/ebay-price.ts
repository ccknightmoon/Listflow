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
import { AUTO_ACCEPT_ERROR, autoAcceptAfterDrop, reviseAutoAcceptXml } from "./offer-auto-accept";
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

  let status = await tradingRequest("ReviseInventoryStatus", reviseInventoryStatusXml(listingId, price));
  if (accepted(status.body)) return { ok: true, method: "status" };
  // Plan item 23: an auto-accept price at/above the new price blocks the drop.
  // Move it under the new price (same share of the price), or remove it, then retry once.
  if (AUTO_ACCEPT_ERROR.test(status.body) && (await moveAutoAcceptUnder(listingId, price))) {
    status = await tradingRequest("ReviseInventoryStatus", reviseInventoryStatusXml(listingId, price));
    if (accepted(status.body)) return { ok: true, method: "status" };
  }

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

/** Reads the live listing's price, auto-accept and floor, then moves the auto-accept under `newPrice` (or removes it). */
async function moveAutoAcceptUnder(listingId: string, newPrice: number): Promise<boolean> {
  try {
    const { body } = await tradingRequest("GetItem", `<?xml version="1.0" encoding="utf-8"?><GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ItemID>${listingId}</ItemID></GetItemRequest>`);
    const num = (tag: string) => { const m = body.match(new RegExp(`<${tag}[^>]*>([0-9.]+)</${tag}>`)); return m ? Number(m[1]) : NaN; };
    const oldPrice = num("StartPrice");
    const oldAA = num("BestOfferAutoAcceptPrice");
    const floor = num("MinimumBestOfferPrice");
    const next = Number.isFinite(oldAA) ? autoAcceptAfterDrop(oldPrice, oldAA, newPrice, Number.isFinite(floor) ? floor : null) : null;
    return accepted((await tradingRequest("ReviseFixedPriceItem", reviseAutoAcceptXml(listingId, next))).body);
  } catch {
    return false;
  }
}

/**
 * After a price RAISE (review round 3): eBay keeps the old auto-accept dollar
 * amount, so a $40 listing auto-accepting at $36 raised to $60 would still
 * accept $36 (60%). Keep the same share of the price instead. Best-effort:
 * true when there was nothing to change or eBay took the new value.
 */
export async function keepAutoAcceptShare(listingId: string, oldPrice: number | null, newPrice: number): Promise<boolean> {
  if (oldPrice == null || !(oldPrice > 0) || Math.round(newPrice * 100) <= Math.round(oldPrice * 100)) return true;
  if (!isValidEbayItemId(listingId)) return false;
  try {
    const { body } = await tradingRequest("GetItem", `<?xml version="1.0" encoding="utf-8"?><GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ItemID>${listingId}</ItemID></GetItemRequest>`);
    const num = (tag: string) => { const m = body.match(new RegExp(`<${tag}[^>]*>([0-9.]+)</${tag}>`)); return m ? Number(m[1]) : NaN; };
    const oldAA = num("BestOfferAutoAcceptPrice");
    if (!Number.isFinite(oldAA)) return true; // no auto-accept on this listing
    const floor = num("MinimumBestOfferPrice");
    const next = autoAcceptAfterDrop(oldPrice, oldAA, newPrice, Number.isFinite(floor) ? floor : null);
    if (next != null && Math.round(next * 100) === Math.round(oldAA * 100)) return true;
    return accepted((await tradingRequest("ReviseFixedPriceItem", reviseAutoAcceptXml(listingId, next))).body);
  } catch {
    return false;
  }
}

/** Sets (or with null, removes) a live listing's Best Offer auto-accept price. */
export async function reviseListingAutoAccept(listingId: string, value: number | null): Promise<{ ok: boolean; error?: string }> {
  if (!isValidEbayItemId(listingId)) return { ok: false, error: "Invalid eBay listing ID" };
  try {
    const { body } = await tradingRequest("ReviseFixedPriceItem", reviseAutoAcceptXml(listingId, value));
    return accepted(body) ? { ok: true } : { ok: false, error: priceErrorMessage(body) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** eBay takes up to 4 listings in one ReviseInventoryStatus call. */
export const PRICE_BATCH_MAX = 4;

export function reviseInventoryStatusBatchXml(items: Array<{ listingId: string; price: number }>): string {
  const body = items.map((i) => `<InventoryStatus><ItemID>${i.listingId}</ItemID><StartPrice>${i.price.toFixed(2)}</StartPrice></InventoryStatus>`).join("");
  return `<?xml version="1.0" encoding="utf-8"?><ReviseInventoryStatusRequest xmlns="urn:ebay:apis:eBLBaseComponents">${body}</ReviseInventoryStatusRequest>`;
}

/**
 * A 4-item call counts only when eBay names every item back and refused
 * none (Success, or Warning with warning-level notes only). Anything else
 * (Failure, PartialFailure, an item missing) sends each item again on its
 * own, so a failed one is never reported as changed.
 */
export function batchAccepted(xml: string, items: Array<{ listingId: string }>): boolean {
  // Success, or Warning whose notes are all warnings (no item was refused).
  if (!/<Ack>(Success|Warning)<\/Ack>/.test(xml) || /<SeverityCode>Error<\/SeverityCode>/.test(xml)) return false;
  return items.every((i) => xml.includes(`<ItemID>${i.listingId}</ItemID>`));
}

type Pending = { listingId: string; price: number; sku: string | null; resolve: (r: PriceResult) => void; reject: (e: unknown) => void };

/**
 * Bulk price drops on the server queue: price changes for the same seller
 * that arrive together go to eBay 4 per call. If eBay doesn't accept the
 * whole call, each one goes again on its own (same price again is
 * harmless), with the usual fallbacks. `run` sets up that seller's eBay
 * context; `single` is the one-at-a-time path.
 */
export function createPriceBatcher(opts: {
  run: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  send?: (xml: string) => Promise<{ body: string }>;
  single?: (listingId: string, price: number, sku: string | null) => Promise<PriceResult>;
  waitMs?: number;
}) {
  const send = opts.send ?? ((xml: string) => tradingRequest("ReviseInventoryStatus", xml));
  const single = opts.single ?? ((id: string, price: number, sku: string | null) => reviseListingPrice(id, price, sku));
  const queues = new Map<string, Pending[]>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  async function flush(key: string) {
    const t = timers.get(key);
    if (t) clearTimeout(t);
    timers.delete(key);
    const all = queues.get(key) ?? [];
    queues.delete(key);
    for (let k = 0; k < all.length; k += PRICE_BATCH_MAX) {
      const group = all.slice(k, k + PRICE_BATCH_MAX);
      void opts.run(key, async () => {
        if (group.length > 1) {
          const res = await send(reviseInventoryStatusBatchXml(group)).catch(() => null);
          if (res && batchAccepted(res.body, group)) {
            for (const g of group) g.resolve({ ok: true, method: "status" });
            return;
          }
        }
        await Promise.all(group.map((g) => single(g.listingId, g.price, g.sku).then(g.resolve, g.reject)));
      }).catch((e) => { for (const g of group) g.reject(e); });
    }
  }

  return {
    revise(key: string, listingId: string, price: number, sku: string | null): Promise<PriceResult> {
      if (!isValidEbayItemId(listingId)) return Promise.resolve({ ok: false, error: "Invalid eBay listing ID" });
      if (!Number.isFinite(price) || price < MIN_PRICE) return Promise.resolve({ ok: false, error: "Price below eBay's minimum" });
      return new Promise<PriceResult>((resolve, reject) => {
        const q = queues.get(key) ?? [];
        q.push({ listingId, price, sku, resolve, reject });
        queues.set(key, q);
        if (q.length >= PRICE_BATCH_MAX) void flush(key);
        else if (!timers.has(key)) timers.set(key, setTimeout(() => void flush(key), opts.waitMs ?? 40));
      });
    },
  };
}
