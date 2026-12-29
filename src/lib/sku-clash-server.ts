// A save hit "SKU already on another draft" (Dec 20, 2026). Server only.
//
// When the only other holder is an unlisted, unscheduled, non-lot draft that
// is clearly an older copy of the SAME item (isCopyOfSameItem: same cover
// photo), take the SKU off it so the save can go through. Anything else is
// left alone and named back to the seller as before.
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCopyOfSameItem, skuHolder, type CopyCheck, type SkuHolder } from "@/lib/sku-holder";

interface HolderRow {
  id: string;
  title: string | null;
  photo_hash?: string | null;
  ebay_listing_id: string | null;
  ebay_scheduled_for: string | null;
  lot_parent_id: string | null;
}

export interface SkuClashResult {
  holder: SkuHolder | null;
  /** The SKU was taken off an older copy of this item; retry the save. */
  freedCopy: boolean;
}

export async function freeSkuFromCopy(
  db: SupabaseClient,
  userId: string,
  sku: string,
  self: CopyCheck & { id?: string | null },
): Promise<SkuClashResult> {
  let q = db
    .from("drafts")
    .select("id, title, photo_hash, ebay_listing_id, ebay_scheduled_for, lot_parent_id")
    .eq("user_id", userId)
    .eq("custom_sku", sku)
    .limit(5);
  if (self.id) q = q.neq("id", self.id);
  const { data, error } = await q;
  if (error || !data?.length) return { holder: null, freedCopy: false };
  const rows = data as unknown as HolderRow[];
  const holder = skuHolder(rows[0]);
  // Only one holder, free to move, and clearly the same item.
  if (rows.length !== 1 || !holder.canTake || !isCopyOfSameItem(self, rows[0])) return { holder, freedCopy: false };
  const { data: freed } = await db
    .from("drafts")
    .update({ custom_sku: null })
    .eq("id", holder.id)
    .eq("user_id", userId)
    .eq("custom_sku", sku)
    .is("ebay_listing_id", null)
    .is("ebay_scheduled_for", null)
    .is("lot_parent_id", null)
    .select("id");
  return { holder, freedCopy: !!freed?.length };
}
