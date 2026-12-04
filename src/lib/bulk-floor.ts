// Speed plan P1-6: one-time "add an 80% Best Offer floor to live listings
// that don't have one" (Sel, Dec 3). Pure planning; the server part
// (bulk-floor-server.ts) re-checks every item and is flag-gated
// (BULK_FLOOR_ENABLED=1) on top of Sel's own confirm. Preview is read-only.
import { floorFromPercent } from "@/lib/price-autopilot";

export const BULK_FLOOR_MAX_PER_CALL = 25;

export interface FloorCandidateRow {
  id: string;
  ebay_listing_id: string | null;
  title?: string | null;
  custom_sku?: string | null;
  suggested_price?: number | string | null;
  best_offer_floor?: number | string | null;
  cost_basis?: number | string | null;
  sold_at?: string | null;
}

export interface FloorPlanItem { id: string; listingId: string; title: string; sku: string | null; price: number; floor: number }

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Live (on eBay, not sold), no floor yet, a price a floor fits under. */
export function planBulkFloors(rows: FloorCandidateRow[], pct: number): { items: FloorPlanItem[]; skipped: number } {
  const items: FloorPlanItem[] = [];
  let skipped = 0;
  for (const r of rows) {
    if (!r.ebay_listing_id || r.sold_at) continue;
    const existing = num(r.best_offer_floor);
    if (existing !== null && existing > 0) continue;
    const price = num(r.suggested_price);
    const floor = floorFromPercent(price, pct, num(r.cost_basis));
    if (price === null || floor === null) { skipped++; continue; }
    items.push({ id: r.id, listingId: String(r.ebay_listing_id), title: String(r.title ?? ""), sku: r.custom_sku ?? null, price, floor });
  }
  return { items, skipped };
}

export function bulkFloorLive(env: Record<string, string | undefined> = process.env): boolean {
  return env.BULK_FLOOR_ENABLED === "1";
}
