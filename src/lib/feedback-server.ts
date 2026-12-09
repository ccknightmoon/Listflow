// Plan item 28 (server): leave positive feedback for buyers who are waiting.
// Used by the Feedback tab button and by the hourly sync when the seller
// turned on "Leave feedback for buyers by itself". Run inside ebayContext.
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { EBAY_FEEDBACK_SCOPE, hasScope } from "@/lib/ebay-oauth";
import { logAppEvent } from "@/lib/app-events";
import { AUTO_FEEDBACK_PER_RUN, fetchAwaitingFeedback, leavePositiveFeedback } from "@/lib/ebay-feedback";

export async function leaveFeedbackForAwaiting(text: string, max = AUTO_FEEDBACK_PER_RUN): Promise<{ left: number; skipped: number; failed: number; waiting: number; error?: string }> {
  let items;
  try {
    items = await fetchAwaitingFeedback();
  } catch (e) {
    const m = (e as Error).message;
    return { left: 0, skipped: 0, failed: 0, waiting: 0, error: m === "NEEDS_PERMISSION" ? "Feedback tools need eBay's permission first." : m };
  }
  let left = 0, skipped = 0, failed = 0;
  for (const it of items.slice(0, max)) {
    const r = await leavePositiveFeedback(it, text).catch(() => ({ success: false as const, already: false }));
    if (r.success && !("already" in r && r.already)) left++;
    else if (r.success) skipped++;
    else failed++;
  }
  return { left, skipped, failed, waiting: Math.max(0, items.length - left - skipped) };
}


/**
 * Hourly sync: automatic positive feedback, only when the seller turned it
 * on, gave the feedback permission, and automations aren't paused.
 * Inside ebayContext.run for that seller.
 */
export async function maybeAutoFeedback(db: SupabaseClient, userId: string, grantedScopes: string | null | undefined): Promise<{ skipped?: string; left?: number; failed?: number }> {
  if (!hasScope(grantedScopes, EBAY_FEEDBACK_SCOPE)) return { skipped: "no permission" };
  const { data, error } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  if (error) return { skipped: "settings" };
  const s = parseSpeedSettings((data as { speed_settings?: unknown } | null)?.speed_settings ?? null);
  if (!s.autoBuyerFeedback) return { skipped: "off" };
  if (s.automationsPaused) return { skipped: "paused" };
  const r = await leaveFeedbackForAwaiting(s.buyerFeedbackText);
  if (r.error) {
    await logAppEvent(db, userId, { source: "cron", level: "warning", code: "feedback.auto_failed", message: `Automatic buyer feedback didn't run: ${r.error}` });
    return { skipped: "error" };
  }
  if (r.left) await logAppEvent(db, userId, { source: "cron", level: "info", code: "feedback.auto_left", message: `Left positive feedback for ${r.left} buyer${r.left === 1 ? "" : "s"}.` });
  return { left: r.left, failed: r.failed };
}
