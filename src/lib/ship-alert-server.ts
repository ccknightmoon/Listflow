// Plan item 21: 3 PM (seller's local time) phone alert for orders whose
// eBay ship-by date is today or already passed. Runs from the hourly
// eBay-sync cron, once per local day (claimed with claim_automation_part).
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSchedule, localClock } from "./automation-schedule";
import { fetchUnshippedOrders } from "./ebay-ship-orders";
import { dueTodayCount } from "./ship-by";
import { pushConfigured } from "./push";
import { notify, loadAlertContext } from "./notify-server";
import type { Delivery } from "./notifications";

export const SHIP_ALERT_HOUR = 15;

/**
 * Within the alert window? Right away = 3 PM (a missed tick up to 5 PM).
 * In the roundup = the hour before each roundup, so the alert is queued in
 * time for it (eBay sync runs at :30, the roundup goes at :00).
 */
export function shipAlertWindow(now: number, timeZone: string, delivery: Delivery = "now", roundupHours: number[] = []): { due: boolean; date: string; slot: string } {
  const { date, hour } = localClock(now, timeZone);
  if (delivery === "off") return { due: false, date, slot: date };
  if (delivery === "roundup" && roundupHours.length) {
    const r = roundupHours.find((h) => (h - 1 + 24) % 24 === hour);
    return { due: r !== undefined, date, slot: `${date}@${r ?? ""}` };
  }
  return { due: hour >= SHIP_ALERT_HOUR && hour < SHIP_ALERT_HOUR + 3, date, slot: date };
}

export function shipAlertMessage(count: number, cancelRequests: number): { title: string; body: string; url: string } | null {
  if (count <= 0 && cancelRequests <= 0) return null;
  const parts: string[] = [];
  if (count > 0) parts.push(`${count} order${count === 1 ? "" : "s"} must ship today to stay on time`);
  if (cancelRequests > 0) parts.push(`${cancelRequests} buyer${cancelRequests === 1 ? "" : "s"} asked to cancel (don't ship those)`);
  return { title: count > 0 ? "Ship today 📦" : "Cancel request", body: parts.join(" · "), url: "/ship" };
}

/** Must run inside ebayContext for the seller. Returns what it did. */
export async function maybeSendShipAlert(db: SupabaseClient, userId: string, now = Date.now()): Promise<{ sent?: number; skipped?: string }> {
  if (!pushConfigured()) return { skipped: "push off" };
  const { data: subs } = await db.from("push_subscriptions").select("id").eq("user_id", userId).limit(1);
  if (!subs?.length) return { skipped: "no device" };
  const { data: row } = await db.from("app_settings").select("automation_schedule, automation_last_runs").eq("user_id", userId).maybeSingle();
  const tz = parseSchedule(row?.automation_schedule).timeZone;
  const ctx = await loadAlertContext(db, userId);
  const w = shipAlertWindow(now, tz, ctx.prefs.types.ship, ctx.prefs.roundupHours);
  if (!w.due) return { skipped: "not time" };
  const last = (row?.automation_last_runs ?? {}) as Record<string, unknown>;
  if (last.shipAlert === w.slot) return { skipped: "already sent" };
  // Read eBay FIRST and claim the day only when there's something to send:
  // claiming before the read burned the whole day on one eBay hiccup or a
  // timed-out run (the 4 PM and 5 PM retries then saw "already sent").
  const r = await fetchUnshippedOrders();
  if (r.error) return { skipped: "eBay error" };
  const msg = shipAlertMessage(dueTodayCount(r.items, now, tz), r.items.filter((i) => i.cancelRequested).length);
  if (!msg) return { skipped: "nothing due" };
  const { data: claimed, error } = await db.rpc("claim_automation_part", { p_user: userId, p_part: "shipAlert", p_date: w.slot });
  if (error || claimed !== true) return { skipped: "already sent" };
  const sentR = await notify(db, userId, "ship", msg, { ctx, now });
  return { sent: sentR.sent ?? 0 };
}
