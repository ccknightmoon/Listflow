// Server helpers for speed settings (migration 054). Best-effort reads.
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSpeedSettings, vacationOver } from "@/lib/speed-settings";
import { localClock, parseSchedule } from "@/lib/automation-schedule";
import { logAppEvent } from "@/lib/app-events";
import { notify } from "@/lib/notify-server";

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

/**
 * Vacation mode: on the seller's return day (their time zone), switch
 * automations back on and clear the date. Runs every hour from the cron,
 * before the pause list is read. Returns the sellers switched back on.
 */
export async function endVacations(db: SupabaseClient, now = Date.now()): Promise<string[]> {
  const ended: string[] = [];
  const { data, error } = await db.from("app_settings").select("user_id, speed_settings, automation_schedule").not("speed_settings->>vacationUntil", "is", null).limit(1000);
  if (error) return ended;
  for (const r of (data ?? []) as Array<{ user_id: string; speed_settings?: unknown; automation_schedule?: unknown }>) {
    const s = parseSpeedSettings(r.speed_settings ?? null);
    const tz = parseSchedule(r.automation_schedule ?? null).timeZone;
    if (!vacationOver(s, localClock(now, tz).date)) continue;
    const raw = (r.speed_settings && typeof r.speed_settings === "object" ? r.speed_settings : {}) as Record<string, unknown>;
    // Back to how the seller had it before the trip (paused stays paused).
    const { pausedBeforeVacation, ...rest } = raw;
    const stayPaused = pausedBeforeVacation === true;
    const { error: uErr } = await db.from("app_settings").update({ speed_settings: { ...rest, automationsPaused: stayPaused, vacationUntil: null } }).eq("user_id", r.user_id);
    if (uErr) continue;
    ended.push(r.user_id);
    const what = stayPaused ? "automations stay paused, as you had them before the trip" : "automations are on again";
    await logAppEvent(db, r.user_id, { source: "cron", level: "info", code: "vacation.ended", message: `Welcome back: vacation mode ended and ${what}. Turn off Time Away in eBay if it's still on.` });
    await notify(db, r.user_id, "vacation", { title: "Welcome back", body: `Vacation mode ended: ${what}. Turn off Time Away in eBay if it's still on.`, url: "/settings" }).catch(() => null);
  }
  return ended;
}
