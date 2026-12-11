// What happens when the background sync sees a sale (Phase 2). Best-effort
// and never throws: a missing migration or a push failure can't break sync.
//  1. drafts.sold_at stamped the first time (migration 047) -> tax export COGS.
//  2. Phone alert to the seller's devices (web push; migration 046 + VAPID keys).
import type { SupabaseClient } from "@supabase/supabase-js";
import { saleAlertPayload } from "@/lib/push";
import { notify } from "@/lib/notify-server";
import { delistReminder, type Platform } from "@/lib/crosslist";

export async function recordSales(db: SupabaseClient, userId: string, listingIds: string[], nowIso: string): Promise<{ stamped: number; pushed: number }> {
  if (!listingIds.length) return { stamped: 0, pushed: 0 };
  let stamped = 0;
  let rows: Array<{ id: string; title: string | null; bin_location?: string | null; ebay_listing_id: string }> = [];
  try {
    const { data, error } = await db
      .from("drafts")
      .update({ sold_at: nowIso })
      .eq("user_id", userId)
      .in("ebay_listing_id", listingIds.slice(0, 200))
      .is("sold_at", null)
      .select("id, title, ebay_listing_id");
    if (!error) { stamped = data?.length ?? 0; rows = (data ?? []) as typeof rows; }
  } catch { /* migration 047 not applied */ }
  let pushed = 0;
  try {
    // Only items newly stamped (or every sold id when 047 isn't there) -> no repeat alerts.
    // Cross-listed elsewhere (migration 048)? Put the take-down reminder in the alert.
    const elsewhere = new Map<string, Platform[]>();
    if (rows.length) {
      const { data: x, error: xErr } = await db.from("drafts").select("ebay_listing_id, crosslisted_on").eq("user_id", userId).in("ebay_listing_id", rows.map((r) => r.ebay_listing_id));
      if (!xErr) for (const r of x ?? []) elsewhere.set(String(r.ebay_listing_id), (r.crosslisted_on as Platform[]) ?? []);
    }
    const items = rows.map((r) => {
      const note = delistReminder(elsewhere.get(r.ebay_listing_id));
      return { listingId: r.ebay_listing_id, title: `${r.title ?? "An item"}${note ? ` — ${note}` : ""}` };
    });
    if (items.length) { const r = await notify(db, userId, "sale", saleAlertPayload(items)); pushed = r.sent ?? 0; }
  } catch { /* push is optional */ }
  return { stamped, pushed };
}
