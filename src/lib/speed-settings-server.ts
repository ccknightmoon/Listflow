// Server helpers for speed settings (migration 054). Best-effort reads.
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSpeedSettings } from "@/lib/speed-settings";

/** Sellers who tapped "Pause all automations" (missing column/rows = nobody). */
export async function pausedAutomationUsers(db: Pick<SupabaseClient, "from">, userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!userIds.length) return out;
  try {
    const { data, error } = await db.from("app_settings").select("user_id, speed_settings").in("user_id", userIds);
    if (error) return out;
    for (const r of (data ?? []) as Array<{ user_id: string; speed_settings?: unknown }>) {
      if (parseSpeedSettings(r.speed_settings ?? null).automationsPaused) out.add(r.user_id);
    }
  } catch {
    /* nobody paused */
  }
  return out;
}
