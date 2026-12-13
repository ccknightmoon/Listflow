// Loads the seller's own listing prices for house pricing (house-prices.ts),
// once per seller per 5 minutes (a 30-item batch asks for 30 prices).
// Best-effort: any failure = no house price (the next source is used).
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAllRows } from "@/lib/db-pages";
import { houseSummary, isGenericBrand, type HouseListing, type HouseQuery } from "@/lib/house-prices";
import type { HouseInput } from "@/lib/price-autopilot";

export const HOUSE_TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: Promise<HouseListing[]> }>();

export async function loadHouseListings(db: SupabaseClient, userId: string): Promise<HouseListing[]> {
  const { data, error } = await selectAllRows<Record<string, unknown>>(
    () => db.from("drafts")
      .select("title, brand, item_type, size, suggested_price, ebay_listed_at, created_at, imported_from_ebay_at, ebay_listing_id, lot_parent_id, lot_items")
      .eq("user_id", userId)
      .not("ebay_listing_id", "is", null),
    { maxRows: 20_000 },
  );
  if (error) return [];
  const out: HouseListing[] = [];
  for (const d of data) {
    // Lots and lot pieces aren't priced like single items.
    if (d.lot_parent_id || (Array.isArray(d.lot_items) && d.lot_items.length)) continue;
    const price = Number(d.suggested_price);
    if (!Number.isFinite(price) || price <= 0) continue;
    out.push({
      title: String(d.title ?? ""),
      brand: (d.brand as string | null) ?? null,
      itemType: (d.item_type as string | null) ?? null,
      size: (d.size as string | null) ?? null,
      price,
      listedAt: (d.ebay_listed_at as string | null) ?? (d.created_at as string | null) ?? null,
      madeHere: !d.imported_from_ebay_at,
    });
  }
  return out;
}

export function cachedHouseListings(db: SupabaseClient, userId: string, now = Date.now(), load: typeof loadHouseListings = loadHouseListings): Promise<HouseListing[]> {
  const hit = cache.get(userId);
  if (hit && now - hit.at < HOUSE_TTL_MS) return hit.value;
  const value = load(db, userId).catch(() => [] as HouseListing[]);
  if (cache.size >= 200) cache.delete(cache.keys().next().value as string);
  cache.set(userId, { at: now, value });
  return value;
}

export function clearHouseCache(): void {
  cache.clear();
}

/** Everything decidePrice needs from the seller's own listings. */
export async function houseInput(db: SupabaseClient, userId: string, q: HouseQuery): Promise<HouseInput | null> {
  const listings = await cachedHouseListings(db, userId);
  if (!listings.length) return null;
  const { similar, kind } = houseSummary(q, listings);
  return { similar, kind, brandMatters: !isGenericBrand(q.brand), isNew: /^new\b/i.test(q.condition ?? "") };
}
