// Listing pace, server side: Home card data and the evening reminder.
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { listingPace, reminderText, shouldRemind, type Pace } from "@/lib/listing-pace";
import { logAppEvent } from "@/lib/app-events";
import { notify } from "@/lib/notify-server";

export async function loadPace(db: SupabaseClient, userId: string, now = Date.now(), tzOffsetMin: number | null = null): Promise<Pace> {
  const since = new Date(now - 8 * 86_400_000).toISOString();
  // One read returns at most 1,000 rows; 200 listings a day is 1,400 a week.
  const listedPage = (from: number) =>
    db.from("drafts").select("ebay_listed_at").eq("user_id", userId).gte("ebay_listed_at", since).order("ebay_listed_at", { ascending: false }).range(from, from + 999);
  const listed = async () => {
    const all: Array<string | null> = [];
    for (let from = 0; from < 5000; from += 1000) {
      const rows = (await listedPage(from)).data ?? [];
      all.push(...rows.map((r) => (r.ebay_listed_at as string | null) ?? null));
      if (rows.length < 1000) break;
    }
    return all;
  };
  const [recent, last, waiting, settings] = await Promise.all([
    listed(),
    db.from("drafts").select("ebay_listed_at").eq("user_id", userId).not("ebay_listed_at", "is", null).order("ebay_listed_at", { ascending: false }).limit(1),
    db.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", userId).is("ebay_listing_id", null).is("lot_parent_id", null).is("sold_at", null),
    db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle(),
  ]);
  const goal = parseSpeedSettings((settings.data as { speed_settings?: unknown } | null)?.speed_settings ?? null).listGoal;
  return listingPace({
    listedAt: recent,
    lastListedAt: ((last.data ?? [])[0]?.ebay_listed_at as string | null) ?? null,
    draftsWaiting: waiting.count ?? 0,
    goal,
    tzOffsetMin,
  }, now);
}

/** Evening run: one phone reminder after 3+ days with nothing listed (at most every 3 days). */
export async function maybePaceReminder(db: SupabaseClient, userId: string, now = Date.now()): Promise<{ sent: boolean; reason?: string }> {
  const pace = await loadPace(db, userId, now);
  const { data: lastRem } = await db.from("app_events").select("created_at").eq("user_id", userId).eq("code", "pace.reminder").order("created_at", { ascending: false }).limit(1);
  if (!shouldRemind(pace, ((lastRem ?? [])[0]?.created_at as string | null) ?? null, now)) return { sent: false, reason: "not due" };
  const msg = reminderText(pace);
  const r = await notify(db, userId, "pace", msg).catch(() => null);
  const n = r?.sent ?? 0;
  await logAppEvent(db, userId, { source: "cron", level: "info", code: "pace.reminder", message: `${msg.title}. ${msg.body}`, detail: { pushed: n, daysSinceLast: pace.daysSinceLast } }).catch(() => false);
  return { sent: n > 0 || r?.route === "queue" };
}
