import { NextRequest, NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { ebayConnectionForUser } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { runSyncPass } from "@/lib/ebay-auto-sync";
import { importAfterSync } from "@/lib/ebay-auto-import-sync";
import { featureBlocked } from "@/lib/billing/entitlements";
import { maybeSendShipAlert } from "@/lib/ship-alert-server";
import { maybeBuyerAlerts } from "@/lib/buyer-alerts-server";
import { saveSaleHistory } from "@/lib/sale-history-server";
import { maybeAutoFeedback } from "@/lib/feedback-server";
import { runPhotoCleanupForUser } from "@/lib/photo-cleanup-server";
import { maybeWarnUsage } from "@/lib/storage-usage-server";
import { triggerWorker } from "@/lib/jobs/trigger";

export const runtime = "nodejs";
export const maxDuration = 60;

// Sync every connected seller with eBay (read-only GetSellerEvents + GetItem
// for edited listings), so sold / ended / eBay-app items update even when
// nobody has the app open. Needs CRON_SECRET.
//
// Runs every hour at :30 from vercel.json (24 daily entries, since Hobby
// crons are daily-only), about 15 eBay-app edits each time. The GitHub
// workflow in .github/workflows/ebay-sync.yml can add a 10-minute schedule
// (off until the repo variable EBAY_SYNC_ENABLED=true is set).
const CONCURRENCY = 4;
/** Photo cleanup gets whatever is left of the 60 s limit, minus a margin. */
const FUNCTION_BUDGET_MS = 54_000;
const MIN_CLEANUP_MS = 5_000;

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }
  const startedAt = Date.now();
  const db = getServiceClient();
  // Safety net: server jobs that are waiting (e.g. a batch handed off when
  // the phone lost signal before the worker was started) get a worker start
  // every hour even if nobody opens the app. Fire-and-forget.
  // Two plain counts (an .or() with timestamps broke PostgREST's parser, so
  // the count was always empty), and the worker is called on the app's own
  // address: the cron runs on the protected deployment URL, where a POST is
  // turned away before it reaches the worker.
  const nowIso = new Date().toISOString();
  const [due, stalled] = await Promise.all([
    db.from("listing_jobs").select("id", { count: "exact", head: true }).eq("status", "queued").lte("run_after", nowIso),
    db.from("listing_jobs").select("id", { count: "exact", head: true }).eq("status", "running").lt("locked_until", nowIso),
  ]);
  const waitingJobs = (due.count ?? 0) + (stalled.count ?? 0);
  const workerOrigin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
  const kicked = waitingJobs > 0 ? await triggerWorker(workerOrigin).catch(() => false) : false;
  const { data: rows, error } = await db.from("ebay_connections").select("user_id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const users = (rows ?? []).map((r) => r.user_id as string);
  const results: Array<{ userId: string; changed?: boolean; skipped?: string; error?: string; imported?: number }> = [];
  let cursor = 0;
  async function worker() {
    while (cursor < users.length) {
      const userId = users[cursor++];
      try {
        if (await featureBlocked(userId, "sync")) { results.push({ userId, skipped: "plan" }); continue; }
        const conn = await ebayConnectionForUser(db, userId);
        if (!conn) { results.push({ userId, skipped: "not connected" }); continue; }
        const r = await ebayContext.run(conn, async () => {
          const pass = await runSyncPass(db, userId, { editLimit: 15 });
          // Listings made in the eBay app -> Listflow (read-only on eBay).
          const imp = await importAfterSync(db, userId, pass.state, pass.persisted, { budgetMs: 20_000 });
          // Every sale kept in own_sale_history, before the offer alerts that read it.
          const history = await saveSaleHistory(db, userId, conn.grantedScopes, { budgetMs: 12_000 }).catch((e: Error) => ({ error: e.message }));
          console.log(JSON.stringify({ event: "sale_history", userId, ...history }));
          // 3 PM local: phone alert for orders due to ship today (once a day).
          const shipAlert = await maybeSendShipAlert(db, userId).catch(() => ({ skipped: "error" }));
          await maybeBuyerAlerts(db, userId).catch(() => null);
          // Plan item 28: positive feedback for buyers, only if the seller turned it on.
          const feedback = await maybeAutoFeedback(db, userId, conn.grantedScopes).catch(() => ({ skipped: "error" }));
          return { ...pass, imported: imp.imported, shipAlert, feedback };
        });
        results.push({ userId, changed: r.summary?.changed ?? false, skipped: r.skipped, imported: r.imported });
      } catch (e) {
        results.push({ userId, error: (e as Error).message });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, users.length) }, () => worker()));
  // Photo storage plan (Dec 13, 2026): every hour, delete the app's copies
  // of photos for items listed 1+ hour ago (after switching each draft to
  // eBay's own copies). Runs at most every 50 min per seller; whatever
  // doesn't fit in the time left is picked up next hour.
  const cleanup: Array<{ userId: string; cleaned?: number; left?: number; skipped?: string; error?: string }> = [];
  for (const userId of users) {
    const left = FUNCTION_BUDGET_MS - (Date.now() - startedAt);
    if (left < MIN_CLEANUP_MS) break;
    try {
      const r = await runPhotoCleanupForUser(userId, { budgetMs: left - 3_000 });
      cleanup.push({ userId, cleaned: r.draftsCleaned, left: r.leftForNextRun, skipped: r.skippedReason });
      if (r.skippedReason !== "ran recently") console.log(JSON.stringify({ event: "photo_cleanup", cron: true, userId, ...r }));
    } catch (e) {
      cleanup.push({ userId, error: (e as Error).message });
    }
  }
  // Storage / download warning for admins (at most once a day per level).
  const usage = await maybeWarnUsage(db).catch(() => null);
  return NextResponse.json({ sellers: users.length, waitingJobs, kicked, results, cleanup, usage: usage ? { storage: usage.storage.level, downloads: usage.downloads.level } : null });
}
