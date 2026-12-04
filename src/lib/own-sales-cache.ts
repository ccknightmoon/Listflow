// Speed plan P1-6: the seller's own sales for the price autopilot, loaded
// once per seller per 5 minutes (a 30-item batch asks for 30 prices).
// Best-effort: any failure = no own-history price (comps are used instead).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { loadOwnSales, type OwnSaleX } from "@/lib/own-sales-server";

export const OWN_SALES_TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: Promise<OwnSaleX[]> }>();

export function cachedOwnSales(
  db: SupabaseClient,
  userId: string,
  connection: EbayConnectionContext,
  now = Date.now(),
  load: typeof loadOwnSales = loadOwnSales,
): Promise<OwnSaleX[]> {
  const hit = cache.get(userId);
  if (hit && now - hit.at < OWN_SALES_TTL_MS) return hit.value;
  const value = load(db, userId, connection, { includeOlder: true }).then((r) => r.sales).catch(() => [] as OwnSaleX[]);
  if (cache.size >= 200) cache.delete(cache.keys().next().value as string);
  cache.set(userId, { at: now, value });
  return value;
}

export function clearOwnSalesCache(): void {
  cache.clear();
}
