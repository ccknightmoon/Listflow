// DB side of "AI learns your history": null (no lookup) unless the seller
// switched it on. One bounded query per analysis request (≤300 recent rows).
import type { SupabaseClient } from "@supabase/supabase-js";
import { historyFor, type HistoryLookup, type HistoryRow } from "@/lib/seller-history";

export const HISTORY_ROWS = 300;

export async function loadSellerHistory(db: Pick<SupabaseClient, "from">, userId: string): Promise<HistoryLookup | null> {
  try {
    const { data: s, error } = await db.from("app_settings").select("ai_history_enabled").eq("user_id", userId).maybeSingle();
    if (error || (s as { ai_history_enabled?: boolean } | null)?.ai_history_enabled !== true) return null;
    const { data, error: e2 } = await db
      .from("drafts")
      .select("title, brand, item_type, suggested_price, sold_at, ebay_listing_id, item_specifics")
      .eq("user_id", userId)
      .not("brand", "is", null)
      .order("updated_at", { ascending: false })
      .range(0, HISTORY_ROWS - 1);
    if (e2 || !data?.length) return null;
    const rows = data as HistoryRow[];
    return (q) => historyFor(rows, q);
  } catch {
    return null;
  }
}
