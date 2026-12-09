// Server helpers for speed settings (migration 054). Best-effort reads.
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSpeedSettings } from "@/lib/speed-settings";

/**
 * Sellers who tapped "Pause all automations". Used before automations that
 * change things on eBay, so it fails CLOSED: if the switch can't be read,
 * everyone counts as paused (better to skip a day than to ignore a pause).
 * Only a missing column (database update not applied yet) means nobody.
 */
export async function pausedAutomationUsers(db: Pick<SupabaseClient, "from">, userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!userIds.length) return out;
  try {
    const { data, error } = await db.from("app_settings").select("user_id, speed_settings").in("user_id", userIds);
    if (error) {
      const missingColumn = (error as { code?: string }).code === "42703" || /speed_settings/.test(String((error as { message?: string }).message ?? "")) && /does not exist|column/i.test(String((error as { message?: string }).message ?? ""));
      return missingColumn ? out : new Set(userIds);
    }
    for (const r of (data ?? []) as Array<{ user_id: string; speed_settings?: unknown }>) {
      if (parseSpeedSettings(r.speed_settings ?? null).automationsPaused) out.add(r.user_id);
    }
  } catch {
    return new Set(userIds); // couldn't check -> treat as paused
  }
  return out;
}
