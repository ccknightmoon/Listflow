// Plan item 28 (server): leave positive feedback for buyers who are waiting.
// Used by the Feedback tab button and by the hourly sync when the seller
// turned on "Leave feedback for buyers by itself". Run inside ebayContext.
import { parseApprovalModes, feedbackBenefitLines } from "@/lib/approvals";
import { createProposal, skippedRecently } from "@/lib/approvals-server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { EBAY_FEEDBACK_SCOPE, hasScope } from "@/lib/ebay-oauth";
import { logAppEvent } from "@/lib/app-events";
import { AUTO_FEEDBACK_PER_RUN, fetchAwaitingFeedback, leavePositiveFeedback } from "@/lib/ebay-feedback";

export async function leaveFeedbackForAwaiting(
  text: string,
  max = AUTO_FEEDBACK_PER_RUN,
  opts: { skip?: Set<string>; budgetMs?: number; only?: Set<string> } = {},
): Promise<{ left: number; skipped: number; failed: number; waiting: number; failedIds: string[]; error?: string }> {
  const deadline = Date.now() + (opts.budgetMs ?? 25_000);
  let items;
  try {
    items = await fetchAwaitingFeedback();
  } catch (e) {
    const m = (e as Error).message;
    return { left: 0, skipped: 0, failed: 0, waiting: 0, failedIds: [], error: m === "NEEDS_PERMISSION" ? "Feedback tools need eBay's permission first." : m };
  }
  let left = 0, skipped = 0, failed = 0;
  const failedIds: string[] = [];
  const todo = items.filter((it) => !opts.skip?.has(it.orderLineItemId) && (!opts.only || opts.only.has(it.orderLineItemId))).slice(0, max);
  for (const it of todo) {
    if (Date.now() > deadline) break;
    const r = await leavePositiveFeedback(it, text).catch(() => ({ success: false as const, already: false }));
    if (r.success && !("already" in r && r.already)) left++;
    else if (r.success) skipped++;
    else { failed++; failedIds.push(it.orderLineItemId); }
  }
  return { left, skipped, failed, failedIds, waiting: Math.max(0, items.length - left - skipped) };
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
  // Ask-first (default): once a day, list the buyers waiting for feedback as
  // a proposal; nothing is left until the seller approves.
  const rawS = ((data as { speed_settings?: unknown } | null)?.speed_settings ?? {}) as Record<string, unknown>;
  if (parseApprovalModes(rawS.approval).buyer_feedback === "ask") {
    const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const { data: recent } = await db.from("automation_proposals").select("id").eq("user_id", userId).eq("kind", "buyer_feedback").gte("created_at", since).limit(1);
    if (recent?.length) return { skipped: "asked today" };
    let waiting;
    try { waiting = await fetchAwaitingFeedback(); } catch { return { skipped: "error" }; }
    const skipped = await skippedRecently(db, userId, "buyer_feedback");
    const list = waiting.filter((w) => !skipped.has(w.listingId)).slice(0, 50);
    await createProposal(db, userId, "buyer_feedback", list.map((w) => ({ listingId: w.listingId, draftId: null, title: w.title, action: { orderLineItemId: w.orderLineItemId, text: s.buyerFeedbackText } })), { headline: `Leave positive feedback for ${list.length} buyer${list.length === 1 ? "" : "s"} who paid.`, lines: feedbackBenefitLines(list.length), count: list.length });
    return { skipped: "asked" };
  }
  // Items eBay refused in the last day are skipped, so a few bad ones can't
  // block newer buyers or burn calls every hour. Small batch + time limit:
  // this runs inside the hourly sync (60 s for every seller).
  const raw = ((data as { speed_settings?: unknown } | null)?.speed_settings ?? {}) as Record<string, unknown>;
  const now = Date.now();
  const prevSkip = (raw.feedbackSkip && typeof raw.feedbackSkip === "object" ? raw.feedbackSkip : {}) as Record<string, string>;
  const skipMap: Record<string, string> = {};
  for (const [id, at] of Object.entries(prevSkip).slice(-300)) if (now - Date.parse(at) < 86_400_000) skipMap[id] = at;
  const r = await leaveFeedbackForAwaiting(s.buyerFeedbackText, 10, { skip: new Set(Object.keys(skipMap)), budgetMs: 12_000 });
  if (r.failedIds.length || Object.keys(skipMap).length !== Object.keys(prevSkip).length) {
    for (const id of r.failedIds) skipMap[id] = new Date(now).toISOString();
    // Re-read first: eBay calls above take seconds, and a Settings save made
    // meanwhile (pause, vacation, auto-feedback off) must not be undone.
    const fresh = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
    const latest = (!fresh.error && fresh.data && typeof (fresh.data as { speed_settings?: unknown }).speed_settings === "object" ? (fresh.data as { speed_settings: Record<string, unknown> }).speed_settings : null);
    if (latest) await db.from("app_settings").update({ speed_settings: { ...latest, feedbackSkip: skipMap } }).eq("user_id", userId);
  }
  if (r.error) {
    await logAppEvent(db, userId, { source: "cron", level: "warning", code: "feedback.auto_failed", message: `Automatic buyer feedback didn't run: ${r.error}` });
    return { skipped: "error" };
  }
  if (r.left) await logAppEvent(db, userId, { source: "cron", level: "info", code: "feedback.auto_left", message: `Left positive feedback for ${r.left} buyer${r.left === 1 ? "" : "s"}.` });
  return { left: r.left, failed: r.failed };
}
