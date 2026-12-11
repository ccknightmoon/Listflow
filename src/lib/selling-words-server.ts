// DB side of round 5 #7. Sold = drafts.sold_at set; unsold = listed on eBay
// for 30+ days and not sold (fresher listings haven't had their chance yet).
// Follows "Learn my fixes" (on by default, per seller). One bounded query.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sellingWords, sellingWordsPromptText, type SellingWordsByType, type WordRow } from "@/lib/selling-words";

export const WORD_ROWS = 2000;
const UNSOLD_AFTER_MS = 30 * 86_400_000;

export async function loadSellingWords(db: Pick<SupabaseClient, "from">, userId: string, now = Date.now()): Promise<SellingWordsByType[]> {
  try {
    const { data: s, error } = await db.from("app_settings").select("learn_fixes_enabled").eq("user_id", userId).maybeSingle();
    if (error || (s as { learn_fixes_enabled?: boolean } | null)?.learn_fixes_enabled === false) return [];
    const { data, error: e2 } = await db
      .from("drafts")
      .select("title, item_type, sold_at, ebay_listing_id, ebay_listed_at")
      .eq("user_id", userId)
      .not("item_type", "is", null)
      .order("updated_at", { ascending: false })
      .range(0, WORD_ROWS - 1);
    if (e2 || !data?.length) return [];
    const rows: WordRow[] = [];
    for (const r of data as Array<{ title: string | null; item_type: string | null; sold_at: string | null; ebay_listing_id: string | null; ebay_listed_at: string | null }>) {
      if (r.sold_at) rows.push({ title: r.title, item_type: r.item_type, sold: true });
      else if (r.ebay_listing_id && r.ebay_listed_at && now - Date.parse(r.ebay_listed_at) >= UNSOLD_AFTER_MS) rows.push({ title: r.title, item_type: r.item_type, sold: false });
    }
    return sellingWords(rows);
  } catch {
    return [];
  }
}

export async function loadSellingWordsPrompt(db: Pick<SupabaseClient, "from">, userId: string): Promise<string> {
  return sellingWordsPromptText(await loadSellingWords(db, userId));
}
