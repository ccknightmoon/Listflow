// Web push "Sold!" alerts (Phase 2). Server only.
// Needs env VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY (+ optional VAPID_SUBJECT)
// and migration 046. Without them nothing is sent. Generate keys once with:
//   npx web-push generate-vapid-keys
import type { SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";

export function pushConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

export interface SaleAlertItem { listingId: string; title: string }

/** Notification text: one sale -> its title; several -> a count. */
export function saleAlertPayload(items: SaleAlertItem[]): { title: string; body: string; url: string } {
  if (items.length === 1) return { title: "Sold! 🎉", body: items[0].title.slice(0, 200), url: "/ship" };
  return { title: `Sold ${items.length} items 🎉`, body: items.slice(0, 3).map((i) => i.title.slice(0, 40)).join(" · "), url: "/ship" };
}

export function isValidSubscription(s: unknown): s is { endpoint: string; keys: { p256dh: string; auth: string } } {
  const x = s as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  return !!x && typeof x.endpoint === "string" && /^https:\/\//.test(x.endpoint) && x.endpoint.length <= 1000 &&
    typeof x.keys?.p256dh === "string" && x.keys.p256dh.length <= 200 && typeof x.keys?.auth === "string" && x.keys.auth.length <= 100;
}

export async function sendSaleAlerts(db: SupabaseClient, userId: string, items: SaleAlertItem[], send = webpush.sendNotification): Promise<number> {
  if (!items.length) return 0;
  return sendPush(db, userId, saleAlertPayload(items), send);
}

/** Any notification to every device the seller turned alerts on for. Returns how many got it. */
export async function sendPush(db: SupabaseClient, userId: string, message: { title: string; body: string; url: string }, send = webpush.sendNotification): Promise<number> {
  if (!pushConfigured()) return 0;
  const { data, error } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", userId).limit(20);
  if (error || !data?.length) return 0;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:support@listflow.app", process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const payload = JSON.stringify(message);
  let sent = 0;
  for (const s of data) {
    try {
      await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
      sent++;
    } catch (e) {
      // Gone (unsubscribed / expired): forget this device.
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
    }
  }
  return sent;
}
