// Server side of "this SKU is already on a live eBay listing" (pure rules
// in sku-live-core.ts). Must run inside ebayContext to read eBay's active
// list; without eBay (or if eBay fails) only the drafts are checked and
// listing is never blocked by a failed check.
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { createSwrCache } from "@/lib/swr-cache";
import { findHolder, normSku, type LiveSkuHolder, type SkuActiveListing, type SkuDraftRow } from "@/lib/sku-live-core";

export type SkuCheck = { status: "free" } | { status: "live"; holder: LiveSkuHolder } | { status: "unknown" };

// Listing 200 items in a row must not pull the whole eBay store (~7 big calls
// for 1,300 listings) before every one of them: publishing empties the shared
// listings cache, so the SKU check keeps its own copy for a while.
const SKU_LIST_MS = 10 * 60_000;
const skuLists = createSwrCache<SkuActiveListing[] | null>();

async function activeListings(userId: string, force: boolean): Promise<SkuActiveListing[] | null> {
  try {
    const r = await skuLists.get(userId, { freshMs: SKU_LIST_MS, staleMs: SKU_LIST_MS, force }, async () => {
      const list = await fetchAllOfListType("ActiveList");
      if (isListTypeError(list)) return null;
      return list.items.map((x) => toListing(x, "active")).map((l) => ({ listingId: String(l.listingId), title: l.title, sku: l.sku }));
    }, (v) => v !== null);
    return r.value;
  } catch {
    return null;
  }
}

/** Forget the kept list (tests). */
export function forgetSkuLists() {
  skuLists.invalidatePrefix("");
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
  let active = opts.ebay === false ? null : await activeListings(userId, false);
  // The kept list can be minutes old. It may only say "free": as soon as a
  // listed draft or the list itself points at another listing, ask eBay again.
  const suspect = drafts.some((d) => d.id !== self.draftId && !!d.ebay_listing_id && !d.sold_at && !d.lot_parent_id) || !!findHolder(sku, self, drafts, active);
  if (suspect && opts.ebay !== false) active = await activeListings(userId, true);
  const holder = findHolder(sku, self, drafts, active);
  if (holder) return { status: "live", holder };
  if (error && !active) return { status: "unknown" };
  return { status: "free" };
}
