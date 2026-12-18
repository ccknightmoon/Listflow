// Server side of "this SKU is already on a live eBay listing" (pure rules
// in sku-live-core.ts). Must run inside ebayContext to read eBay's active
// list; without eBay (or if eBay fails) only the drafts are checked and
// listing is never blocked by a failed check.
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { findHolder, normSku, type LiveSkuHolder, type SkuActiveListing, type SkuDraftRow } from "@/lib/sku-live-core";

export type SkuCheck = { status: "free" } | { status: "live"; holder: LiveSkuHolder } | { status: "unknown" };

async function activeListings(): Promise<SkuActiveListing[] | null> {
  try {
    const r = await fetchAllOfListType("ActiveList");
    if (isListTypeError(r)) return null;
    return r.items.map((x) => toListing(x, "active")).map((l) => ({ listingId: String(l.listingId), title: l.title, sku: l.sku }));
  } catch {
    return null;
  }
}

export async function findLiveSkuHolder(
  supabase: SupabaseClient,
  userId: string,
  sku: string,
  self: { draftId?: string | null; listingId?: string | null },
  opts: { ebay?: boolean } = {},
): Promise<SkuCheck> {
  // A check that fails never blocks listing.
  try {
    return await lookUp(supabase, userId, sku, self, opts);
  } catch {
    return { status: "unknown" };
  }
}

async function lookUp(
  supabase: SupabaseClient,
  userId: string,
  sku: string,
  self: { draftId?: string | null; listingId?: string | null },
  opts: { ebay?: boolean } = {},
): Promise<SkuCheck> {
  const want = normSku(sku);
  if (!want) return { status: "free" };
  // SKUs are letters and digits only, so ilike is an exact case-insensitive match.
  const { data, error } = await supabase
    .from("drafts")
    .select("id, title, custom_sku, ebay_listing_id, ebay_scheduled_for, sold_at, lot_parent_id")
    .eq("user_id", userId)
    .ilike("custom_sku", want.replace(/[%_\\]/g, ""))
    .limit(20);
  const drafts = (data ?? []) as SkuDraftRow[];
  const active = opts.ebay === false ? null : await activeListings();
  const holder = findHolder(sku, self, drafts, active);
  if (holder) return { status: "live", holder };
  if (error && !active) return { status: "unknown" };
  return { status: "free" };
}
