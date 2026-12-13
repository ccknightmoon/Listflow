// Shipping presets for listing screens and the server queue, with weights
// learned from the seller's recent package edits (learnPresetWeights).
// Settings → Shipping presets keeps showing the seller's own saved values.
import type { SupabaseClient } from "@supabase/supabase-js";
import { learnPresetWeights, presetsFromRow, PRESETS_DEFAULT, type LearnedWeight, type ShippingPresetSettings, type WeightSample } from "@/lib/shipping-presets";

/** Package weights of the seller's newest items made in Listflow (newest first). */
export async function recentWeightSamples(db: SupabaseClient, userId: string, limit = 300): Promise<WeightSample[]> {
  const { data, error } = await db.from("drafts")
    .select("item_type, title, package_override")
    .eq("user_id", userId)
    .is("imported_from_ebay_at", null)
    .not("package_override", "is", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  const out: WeightSample[] = [];
  for (const r of (data ?? []) as Array<{ item_type?: string | null; title?: string | null; package_override?: { weightOz?: unknown } | null }>) {
    const w = Number(r.package_override?.weightOz);
    if (Number.isFinite(w) && w > 0) out.push({ itemType: r.item_type ?? null, title: r.title ?? null, weightOz: w });
  }
  return out;
}

export async function presetsWithLearning(db: SupabaseClient, userId: string): Promise<{ settings: ShippingPresetSettings; learned: Record<string, LearnedWeight> }> {
  const { data, error } = await db.from("app_settings").select("shipping_presets").eq("user_id", userId).maybeSingle();
  const base = error ? PRESETS_DEFAULT : presetsFromRow((data as { shipping_presets?: unknown } | null)?.shipping_presets);
  const samples = await recentWeightSamples(db, userId).catch(() => []);
  return learnPresetWeights(base, samples);
}
