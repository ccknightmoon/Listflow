// A SKU the seller types is already on another draft (Dec 15, 2026).
//
// Sel's case: an old draft left over from before a batch was split still
// held SKU 1772, so the right item could never get it. When the other
// holder is a plain unlisted draft, the seller can move the SKU over with
// one tap; listed, scheduled and lot items keep theirs.

export interface SkuHolderRow {
  id: string;
  title?: string | null;
  ebay_listing_id?: string | null;
  ebay_scheduled_for?: string | null;
  lot_parent_id?: string | null;
}

export interface SkuHolder {
  id: string;
  title: string;
  /** True when the SKU may be moved off it (unlisted, unscheduled, not in a lot). */
  canTake: boolean;
}

export function skuHolder(row: SkuHolderRow): SkuHolder {
  return {
    id: row.id,
    title: (row.title ?? "").trim() || "Untitled draft",
    canTake: !row.ebay_listing_id && !row.ebay_scheduled_for && !row.lot_parent_id,
  };
}

export function skuTakenMessage(sku: string, h: SkuHolder | null): string {
  if (!h) return "That SKU is already used by another draft. Choose a different SKU.";
  const short = h.title.length > 60 ? `${h.title.slice(0, 57)}…` : h.title;
  return h.canTake
    ? `SKU ${sku} is on another draft that isn't listed: "${short}".`
    : `SKU ${sku} is on an item that's listed or scheduled: "${short}". Choose a different SKU.`;
}
