// A SKU the seller types is already on another draft (Dec 15, 2026).
//
// Sel's case: an old draft left over from before a batch was split still
// held SKU 1772, so the right item could never get it. When the other
// holder is a plain unlisted draft, the seller can move the SKU over with
// one tap; listed, scheduled and lot items keep theirs.

import { hammingHex } from "@/lib/photo-enhance";
import { SAME_PHOTO_BITS, SIMILAR_PHOTO_BITS, titleSimilarity } from "@/lib/duplicates";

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

// Dec 20, 2026: the same photos went through Listflow twice (a batch that
// never finished, then a fresh one). The old batch's drafts kept SKUs
// 1815-1817, so the new drafts for the SAME shirts could never save their
// SKU. An unlisted holder that is clearly the same item (same or nearly the
// same cover photo) is an older copy: the SKU moves to the draft being saved.
// A different item never loses its SKU here (two cards read as one number
// still goes to the seller).

export interface CopyCheck {
  title?: string | null;
  photo_hash?: string | null;
}

/** True when `holder` is clearly another copy of the item in `self` (cover photo hash + title). */
export function isCopyOfSameItem(self: CopyCheck, holder: CopyCheck): boolean {
  if (!self.photo_hash || !holder.photo_hash) return false;
  const bits = hammingHex(self.photo_hash, holder.photo_hash);
  if (bits <= SAME_PHOTO_BITS) return true;
  return bits <= SIMILAR_PHOTO_BITS && titleSimilarity(self.title, holder.title) >= 0.5;
}

/** Any wording the server uses for "this SKU is on another draft/item" (old and Dec 15+). */
export const SKU_CLASH_TEXT = /SKU is already used|custom_sku|SKU \S+ is on (another draft|an item)/i;
