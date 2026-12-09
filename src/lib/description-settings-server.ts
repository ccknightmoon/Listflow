// The seller's description settings, read the same way for publishing,
// Update on eBay and "Refresh title & description": Shipping & returns notes
// (+ their "Include in listings" switch, migration 051), Store intro and
// "Measurements: see photos" (migration 036). Each read on its own so a
// database without the newer columns still works.
import { isValidAutoAcceptPct } from "./offer-auto-accept";
import type { SupabaseClient } from "@supabase/supabase-js";
import { descriptionPrefsFrom, footerIncluded, type DescriptionPrefs } from "@/lib/store-intro";

export async function loadDescriptionSettings(supabase: SupabaseClient, userId: string): Promise<{ storeFooter: string | null; descPrefs: DescriptionPrefs }> {
  const { data: settingsRow } = await supabase.from("app_settings").select("store_description_footer").eq("user_id", userId).maybeSingle();
  const { data: footerFlag } = await supabase.from("app_settings").select("store_footer_enabled").eq("user_id", userId).maybeSingle();
  const storeFooter = footerIncluded((footerFlag as { store_footer_enabled?: boolean | null } | null)?.store_footer_enabled)
    ? (settingsRow as { store_description_footer?: string | null } | null)?.store_description_footer || null
    : null;
  const { data: introRow } = await supabase
    .from("app_settings")
    .select("store_intro_enabled, store_intro_text, measurements_see_photos")
    .eq("user_id", userId)
    .maybeSingle();
  // Migration 064; a missing column just leaves auto-accept off.
  const { data: aaRow, error: aaErr } = await supabase.from("app_settings").select("offer_auto_accept_pct").eq("user_id", userId).maybeSingle();
  const pct = aaErr ? null : (aaRow as { offer_auto_accept_pct?: number | null } | null)?.offer_auto_accept_pct ?? null;
  return { storeFooter, descPrefs: { ...descriptionPrefsFrom(introRow as Record<string, unknown> | null), offerAutoAcceptPct: isValidAutoAcceptPct(pct) ? pct : null } };
}
