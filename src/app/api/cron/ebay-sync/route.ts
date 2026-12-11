import { NextRequest, NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { ebayConnectionForUser } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { runSyncPass } from "@/lib/ebay-auto-sync";
import { importAfterSync } from "@/lib/ebay-auto-import-sync";
import { featureBlocked } from "@/lib/billing/entitlements";
import { maybeSendShipAlert } from "@/lib/ship-alert-server";
import { maybeBuyerAlerts } from "@/lib/buyer-alerts-server";
import { maybeAutoFeedback } from "@/lib/feedback-server";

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

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }
  const db = getServiceClient();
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
  return NextResponse.json({ sellers: users.length, results });
}
