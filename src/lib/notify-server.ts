// Server side of Notifications (roundup setup, see notifications.ts).
// notify() is the ONE way to alert a seller: it reads their choices, then
// sends now, queues for the roundup / end of quiet hours, or drops it.
// flushNotifications() runs every hour from the cron and sends what's due
// as one combined alert. Every alert is logged in notification_queue.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPush } from "@/lib/push";
import { getServiceClient } from "@/lib/supabase-service";
import { parseSchedule, localClock } from "@/lib/automation-schedule";
import { combinedMessage, flushDue, resolveNotifications, routeAlert, type AlertType, type NotificationPrefs, type QueuedAlert } from "@/lib/notifications";

export interface AlertMessage { title: string; body: string; url: string }

export interface SellerAlertContext { prefs: NotificationPrefs; timeZone: string }

export async function loadAlertContext(db: SupabaseClient, userId: string): Promise<SellerAlertContext> {
  const { data } = await db.from("app_settings").select("speed_settings, automation_schedule").eq("user_id", userId).maybeSingle();
  const row = (data ?? {}) as { speed_settings?: Record<string, unknown> | null; automation_schedule?: unknown };
  return { prefs: resolveNotifications(row.speed_settings?.notifications), timeZone: parseSchedule(row.automation_schedule).timeZone };
}

/** Start of the seller's local day, as an ISO time (good to the hour). */
function localDayStartIso(now: number, timeZone: string): string {
  const { hour } = localClock(now, timeZone);
  const d = new Date(now - hour * 3_600_000);
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

// Sellers can only READ notification_queue (RLS, migration 073), so the row
// is written with the service client. Alerts raised from a seller's own
// session (a sale seen by the sync that runs when the app opens) used to be
// refused by the database, and one meant for the roundup was lost (Dec 21,
// 2026). user_id is always the caller's own, checked by the caller.
function queueWriter(db: SupabaseClient): SupabaseClient {
  try { return getServiceClient(); } catch { return db; /* no service key here (tests, local) */ }
}

export interface NotifyOpts {
  /** Same key never alerts twice (e.g. "offer:123"). */
  dedup?: string;
  expiresInHours?: number | null;
  now?: number;
  ctx?: SellerAlertContext;
  send?: typeof sendPush;
  /** Client that may write notification_queue (tests). */
  writer?: SupabaseClient;
}

export async function notify(db: SupabaseClient, userId: string, type: AlertType, msg: AlertMessage, opts: NotifyOpts = {}): Promise<{ route: "now" | "queue" | "drop" | "dup"; sent?: number }> {
  const now = opts.now ?? Date.now();
  const ctx = opts.ctx ?? (await loadAlertContext(db, userId));
  const { hour } = localClock(now, ctx.timeZone);
  let sentToday = 0;
  if (ctx.prefs.dailyLimit != null && ctx.prefs.types[type] === "now") {
    const { count } = await db.from("notification_queue").select("id", { count: "exact", head: true })
      .eq("user_id", userId).eq("delivered", "now").gte("sent_at", localDayStartIso(now, ctx.timeZone));
    sentToday = count ?? 0;
  }
  const route = routeAlert(ctx.prefs, type, { hour, sentToday, expiresInHours: opts.expiresInHours });
  const row = {
    user_id: userId, type, title: msg.title.slice(0, 120), body: msg.body.slice(0, 400), url: msg.url,
    dedup: opts.dedup ?? null, via_roundup: ctx.prefs.types[type] === "roundup" && route === "queue",
    delivered: route === "now" ? "now" : route === "drop" ? "off" : null,
    sent_at: route === "queue" ? null : new Date(now).toISOString(),
  };
  const ins = await (opts.writer ?? queueWriter(db)).from("notification_queue").insert(row).select("id").maybeSingle();
  if (ins.error) {
    if (ins.error.code === "23505") return { route: "dup" };
    // Table missing / DB hiccup: never lose a right-away alert.
    if (route !== "now") return { route };
  }
  if (route !== "now") return { route };
  const sent = await (opts.send ?? sendPush)(db, userId, msg).catch(() => 0);
  return { route, sent };
}

/** Hourly: send what's due for every seller with waiting alerts. */
export async function flushNotifications(db: SupabaseClient, now = Date.now(), send: typeof sendPush = sendPush): Promise<{ users: number; sent: number }> {
  const { data } = await db.from("notification_queue").select("user_id").is("sent_at", null).limit(5000);
  const users = [...new Set((data ?? []).map((r) => (r as { user_id: string }).user_id))];
  let sent = 0;
  for (const userId of users) {
    try { sent += await flushForUser(db, userId, now, send); } catch { /* next hour */ }
  }
  return { users: users.length, sent };
}

export async function flushForUser(db: SupabaseClient, userId: string, now = Date.now(), send: typeof sendPush = sendPush): Promise<number> {
  const ctx = await loadAlertContext(db, userId);
  const { date, hour } = localClock(now, ctx.timeZone);
  const hourKey = `${date}T${String(hour).padStart(2, "0")}`;
  const { data: rows } = await db.from("notification_queue").select("id, type, title, body, url, created_at, via_roundup")
    .eq("user_id", userId).is("sent_at", null).order("created_at", { ascending: true }).limit(500);
  const queued = (rows ?? []).map((r) => {
    const x = r as { id: number; type: AlertType; title: string; body: string; url: string; created_at: string; via_roundup: boolean };
    return { id: x.id, type: x.type, title: x.title, body: x.body, url: x.url, createdAt: x.created_at, viaRoundup: x.via_roundup } as QueuedAlert & { id: number };
  });
  const due = flushDue(ctx.prefs, hour, queued, null, hourKey);
  if (!due.flush.length) return 0;
  // Once per seller per local hour, even if two crons run.
  const { data: claimed, error } = await db.rpc("claim_automation_part", { p_user: userId, p_part: "notifyFlush", p_date: hourKey });
  if (error || claimed !== true) return 0;
  const ids = (due.flush as Array<QueuedAlert & { id: number }>).map((q) => q.id);
  const shipBody = due.flush.find((q) => q.type === "ship")?.body ?? "";
  const shipCount = Number(/(\d+) order/.exec(shipBody)?.[1] ?? 1);
  const msg = combinedMessage(due.flush, { roundup: due.roundup, hour, shipCount });
  await db.from("notification_queue").update({ sent_at: new Date(now).toISOString(), delivered: due.roundup ? "roundup" : "held" }).in("id", ids).eq("user_id", userId);
  return send(db, userId, msg).catch(() => 0);
}
