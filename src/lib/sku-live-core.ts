// "This SKU is already on a live eBay listing" (Sel, Dec 17, 2026).
//
// Sel's jacket was listed as 13337 and nobody noticed. Sel's rule: when a
// SKU being used is already on an item that's live on eBay, stop and ask.
// "Use it anyway" lists it with that SKU (remembered on the draft in
// sku_live_ok, migration 079); "Change the SKU" goes back to the box.
//
// Pure parts here (tested); the server reads are in sku-live.ts.

export interface LiveSkuHolder {
  /** eBay item number of the live listing that already has the SKU. */
  itemId: string;
  title: string;
  /** The Listflow draft for that listing, when there is one. */
  draftId?: string;
  scheduled?: boolean;
  /** eBay already shows another SKU on that listing (changed in the eBay app):
   * only Listflow's copy still has this one. */
  ebaySku?: string;
}

export interface SkuDraftRow {
  id: string;
  title?: string | null;
  custom_sku?: string | null;
  ebay_listing_id?: string | null;
  ebay_scheduled_for?: string | null;
  sold_at?: string | null;
  lot_parent_id?: string | null;
}

export interface SkuActiveListing {
  listingId: string;
  title: string;
  sku: string | null;
}

/** Compare SKUs ignoring case and spaces at the ends ("abc1 " = "ABC1"). */
export function normSku(s: string | null | undefined): string {
  return (s ?? "").trim().toUpperCase();
}

/**
 * The live listing (other than the item itself) that already carries `sku`,
 * or null. Drafts first (free), then eBay's own active list (catches
 * listings made outside Listflow). Sold, ended and lot pieces never count.
 */
export function findHolder(
  sku: string,
  self: { draftId?: string | null; listingId?: string | null },
  drafts: SkuDraftRow[],
  active: SkuActiveListing[] | null,
): LiveSkuHolder | null {
  const want = normSku(sku);
  if (!want) return null;
  const selfListing = self.listingId ? String(self.listingId) : null;
  let stale: LiveSkuHolder | null = null;
  for (const d of drafts) {
    if (d.id === self.draftId || d.lot_parent_id || d.sold_at) continue;
    if (normSku(d.custom_sku) !== want) continue;
    const listing = d.ebay_listing_id ? String(d.ebay_listing_id) : null;
    if (listing && listing === selfListing) continue;
    // A listed draft only counts while eBay still shows it live (when we
    // have eBay's list); without it, trust the draft.
    if (listing && active && !active.some((a) => a.listingId === listing)) continue;
    const onEbay = listing ? (active?.find((a) => a.listingId === listing)?.sku ?? "").trim() : "";
    if (listing && onEbay && normSku(onEbay) !== want) {
      stale ??= { itemId: listing, title: (d.title ?? "").trim() || "Untitled", draftId: d.id, ebaySku: onEbay };
      continue;
    }
    if (listing) return { itemId: listing, title: (d.title ?? "").trim() || "Untitled", draftId: d.id };
    if (d.ebay_scheduled_for) return { itemId: "", title: (d.title ?? "").trim() || "Untitled", draftId: d.id, scheduled: true };
  }
  for (const a of active ?? []) {
    if (a.listingId === selfListing || normSku(a.sku) !== want) continue;
    return { itemId: a.listingId, title: a.title || "Untitled" };
  }
  return stale;
}

/** The pop-up's words. */
export function liveSkuText(sku: string, h: LiveSkuHolder): { title: string; message: string } {
  const short = h.title.length > 70 ? `${h.title.slice(0, 67)}…` : h.title;
  const where = h.scheduled ? "a scheduled listing" : "a live eBay listing";
  const item = h.itemId ? ` (item ${h.itemId})` : "";
  if (h.ebaySku) {
    return {
      title: `SKU ${sku} is still on another item in Listflow`,
      message: `"${short}"${item} has SKU ${h.ebaySku} on eBay now, but Listflow still has it as ${sku}. Use ${sku} here and Listflow updates that item to ${h.ebaySku}.`,
    };
  }
  return {
    title: `SKU ${sku} is already on ${where}`,
    message: `"${short}"${item} uses SKU ${sku}. Two listings with the same SKU can get mixed up when you pack and ship. Use it anyway only if this really is the right number.`,
  };
}

/** The SKU in "this SKU needs your yes" (liveSkuText's words), or null. */
export function skuToConfirm(text: string | null | undefined): string | null {
  return /uses SKU ([A-Za-z0-9]+)\. Two listings|Use ([A-Za-z0-9]+) here and Listflow updates/.exec(text ?? "")?.slice(1).find(Boolean) ?? null;
}

/** True when the seller already said "use it anyway" for exactly this SKU. */
export function skuConfirmed(sku: string | null | undefined, skuLiveOk: string | null | undefined): boolean {
  return !!normSku(sku) && normSku(sku) === normSku(skuLiveOk);
}
