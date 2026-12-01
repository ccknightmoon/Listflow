// Every seller needs an app_settings row: the sync bookmark, the auto-import
// state and its lease are all `update ... where user_id = X`, which silently
// changes nothing when the row is missing. Found in the Dec 2026 bug hunt: a
// seller who connected eBay but never saved a setting would re-read the same
// 47 hours on every sync and auto-import would say "busy" forever (no row =
// no lease). This makes the row (defaults only), never overwriting one.
import type { SupabaseClient } from "@supabase/supabase-js";

export async function ensureSettingsRow(db: Pick<SupabaseClient, "from">, userId: string): Promise<boolean> {
  try {
    const { error } = await db.from("app_settings").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
    return !error;
  } catch {
    return false;
  }
}
