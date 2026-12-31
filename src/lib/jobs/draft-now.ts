/** What an item's draft says now (the seller may have edited it since the AI read it). */
export type DraftNow = { title: string | null; suggested_price: number | string | null; best_offer_floor: number | string | null; thumbnail_url: string | null; ebay_listing_id?: string | null; ebay_scheduled_for?: string | null };

const money = (v: number | string | null): number | null => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * A finished job keeps the title, price and picture it had when the AI was
 * done. The draft is the truth: without this, an edited title came back as
 * the original one when the batch was opened again (Dec 24, 2026).
 */
export function withDraftNow(result: Record<string, unknown>, d: DraftNow): Record<string, unknown> {
  const out = { ...result };
  if (d.title?.trim()) out.title = d.title;
  const price = money(d.suggested_price);
  if (price !== null) { out.price = price; out.floor = money(d.best_offer_floor); }
  if (d.thumbnail_url) out.thumbnail = d.thumbnail_url;
  if (d.ebay_listing_id || d.ebay_scheduled_for) out.listedNow = true;
  return out;
}
