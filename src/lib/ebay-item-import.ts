// Open a live eBay listing in Listflow: find (or make) the Listflow draft
// linked to it, filled from eBay's current data. Server only; needs an
// eBay request context and the caller's Supabase client (RLS-scoped).
// Same path as the automatic import (src/lib/ebay-auto-import.ts), so a
// listing brought in by hand and one imported in the background are
// identical -- and the unique (user_id, ebay_listing_id) index means the
// two can never both create it.
import type { SupabaseClient } from "@supabase/supabase-js";
import { draftFieldsFromLiveItem, getLiveItem, liveItemHash, type LiveItem } from "@/lib/ebay-item";
import { importOne } from "@/lib/ebay-auto-import";
import { updateIgnoredListings } from "@/lib/ebay-import-state";

export interface ImportResult {
  draftId?: string;
  created?: boolean;
  refreshed?: boolean;
  conflict?: boolean;
  error?: string;
  hash?: string;
}

/** Stores the sync bookkeeping (migration 034); harmless no-op before it's applied. */
export async function markSynced(db: SupabaseClient, userId: string, draftId: string, hash: string, live?: LiveItem): Promise<void> {
  await db.from("drafts").update({ ebay_revision_hash: hash, ebay_synced_at: new Date().toISOString() }).eq("id", draftId).eq("user_id", userId);
  // eBay's version at this sync (migration 076): later syncs merge field by field against it.
  if (live) await saveBase(db, userId, draftId, baseFromLive(live));
}

/** The fields Listflow takes from eBay, as eBay had them (same shape as ebay-sync's fieldsFromEbay). */
export function baseFromLive(live: LiveItem): Record<string, unknown> {
  const f = draftFieldsFromLiveItem(live);
  return {
    title: f.title, brand: f.brand, color: f.color, size: f.size, condition: f.condition, flaws: f.flaws,
    suggested_price: f.suggested_price, description: f.description, photo_urls: f.photo_urls, thumbnail_url: f.thumbnail_url,
    store_category_id: f.store_category_id, item_specifics: f.item_specifics, quantity: f.quantity,
  };
}

/** Best effort; harmless before migration 076. */
export async function saveBase(db: SupabaseClient, userId: string, draftId: string, base: Record<string, unknown>): Promise<void> {
  try {
    await db.from("drafts").update({ ebay_base: base }).eq("id", draftId).eq("user_id", userId);
  } catch { /* column missing */ }
}

const missingColumn = (msg: string | undefined) => /column|schema cache|imported_from_ebay_at|quantity/i.test(msg ?? "");

export async function importLiveItem(db: SupabaseClient, userId: string, itemId: string, opts: { live?: LiveItem } = {}): Promise<ImportResult> {
  const live = opts.live ?? (await getLiveItem(itemId));
  if ("error" in live) return { error: live.error };
  const hash = liveItemHash(live);

  const r = await importOne(db, userId, live, new Date().toISOString());
  if (r.kind === "exists" && r.draftId) return { draftId: r.draftId, created: false, hash };
  if (r.kind === "linked") return { draftId: r.draftId, created: false, hash };
  if (r.kind === "exists") return { error: "This listing is being brought into Listflow right now — try again in a moment." };
  if (r.kind === "created") {
    // Brought in by hand: automatic import may pick it up again if it's deleted later.
    await updateIgnoredListings(db, userId, [], [itemId]);
    return { draftId: r.draftId, created: true, hash };
  }
  if (r.kind === "error" && !missingColumn(r.error)) return { error: r.error };

  // Before migration 049 (no import columns yet): the original insert.
  const fields = draftFieldsFromLiveItem(live);
  const { quantity: _q, ...basic } = fields;
  void _q;
  const row = { ...basic, user_id: userId, custom_sku: live.sku && /^[A-Za-z0-9]{1,50}$/.test(live.sku) ? live.sku : null };
  let { data, error } = await db.from("drafts").insert([row]).select("id").single();
  if (error && error.code === "23505") {
    ({ data, error } = await db.from("drafts").insert([{ ...row, custom_sku: null }]).select("id").single());
  }
  if (error || !data?.id) return { error: error?.message ?? "Couldn't open this listing in Listflow." };
  await markSynced(db, userId, data.id as string, hash, live);
  return { draftId: data.id as string, created: true, hash };
}
