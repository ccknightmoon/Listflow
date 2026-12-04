import { NextRequest, NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { decryptToken } from "@/lib/ebay-token-crypto";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchListPage } from "@/lib/ebay-listings";
import { xmlFind } from "@/lib/sales-parse";
import { fetchEbayIdentity, storeEbayIdentity } from "@/lib/ebay-identity";
import { maybeRunWeeklyBackup } from "@/lib/backup";
import { runSyncPass } from "@/lib/ebay-auto-sync";
import { importAfterSync } from "@/lib/ebay-auto-import-sync";
import { sendBackupEmail } from "@/lib/email";
import { autoOffersLive } from "@/lib/auto-offers";
import { runAutoOffers } from "@/lib/auto-offers-server";
import { envOn, runAging } from "@/lib/aging-server";
import { runSmartRelist, smartRelistLive } from "@/lib/smart-relist-server";
import { runBundleOffers, bundleOffersLive } from "@/lib/bundle-offers-server";
import { pausedAutomationUsers } from "@/lib/speed-settings-server";
import { maybeSendWeekly } from "@/lib/weekly-summary-server";
import { runSelfCheck } from "@/lib/self-check";
import { logAppEvent, purgeOldEvents } from "@/lib/app-events";

export const runtime = "nodejs";
export const maxDuration = 60;

// Daily: record each seller's active-listing count (read-only eBay call),
// so sell-through for past periods is exact. Needs migration 026; returns
// a clear error until it's applied. Scheduled in vercel.json.
const CONCURRENCY = 5;

type ConnectionRow = { user_id: string; ebay_user_id: string | null; ebay_eias_token?: string | null; encrypted_refresh_token: string };

async function snapshotOne(
  supabase: ReturnType<typeof getServiceClient>,
  row: ConnectionRow,
  today: string,
): Promise<{ userId: string; activeCount?: number; error?: string }> {
  try {
    const connection = {
      userId: row.user_id,
      ebayUserId: row.ebay_user_id,
      refreshToken: decryptToken(row.encrypted_refresh_token),
      grantedScopes: (row as { granted_scopes?: string | null }).granted_scopes ?? null,
      policies: {},
    };
    const { body } = await ebayContext.run(connection, () => fetchListPage("ActiveList", 1));
    // Backfill which eBay user this connection is (needed to match eBay's
    // account-deletion notifications); one read-only call, once per seller.
    if (!row.ebay_user_id || (row.ebay_eias_token === null && "ebay_eias_token" in row)) {
      await ebayContext.run(connection, fetchEbayIdentity)
        .then((id) => storeEbayIdentity(supabase, row.user_id, id))
        .catch(() => {});
    }
    if (!body.includes("<Ack>Success</Ack>") && !body.includes("<Ack>Warning</Ack>")) {
      return { userId: row.user_id, error: "eBay error" };
    }
    // Daily safety net for the background sync (eBay-app edits, sold /
    // ended, items listed outside Listflow).
    await ebayContext.run(connection, async () => {
      const pass = await runSyncPass(supabase, row.user_id, { editLimit: 25 });
      // ...and import listings made in the eBay app (read-only on eBay).
      await importAfterSync(supabase, row.user_id, pass.state, pass.persisted, { budgetMs: 15_000 });
    }).catch((e) => logAppEvent(supabase, row.user_id, { source: "cron", code: "sync.daily_failed", message: `Daily eBay sync failed: ${(e as Error)?.message ?? e}` }));
    const activeCount = parseInt(xmlFind(xmlFind(body, "ActiveList"), "TotalNumberOfEntries") || xmlFind(body, "TotalNumberOfEntries") || "0", 10) || 0;
    const { error: upErr } = await supabase
      .from("active_listing_snapshots")
      .upsert({ user_id: row.user_id, snapshot_date: today, active_count: activeCount, captured_at: new Date().toISOString() });
    return upErr ? { userId: row.user_id, error: upErr.message } : { userId: row.user_id, activeCount };
  } catch (e) {
    return { userId: row.user_id, error: (e as Error).message };
  }
}

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }
  const supabase = getServiceClient();
  const { data: connections, error } = await supabase.from("ebay_connections").select("*");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const today = new Date().toISOString().slice(0, 10);
  const results: Array<{ userId: string; activeCount?: number; error?: string }> = [];
  // Every connected seller, a few at a time (each is one read-only eBay
  // call); one seller's failure never stops the others.
  const rows = connections ?? [];
  let cursor = 0;
  async function worker() {
    while (cursor < rows.length) {
      const row = rows[cursor++];
      results.push(await snapshotOne(supabase, row, today));
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, () => worker()));

  // Daily self-check (Dec 2026): Listflow's own data only, never eBay.
  // Repairs only unambiguous cases (e.g. links a draft that's live on eBay);
  // everything else shows in Settings -> App health.
  const selfCheck: Array<{ userId: string; issues?: number; repaired?: number; error?: string }> = [];
  for (const row of rows) {
    try {
      const r = await runSelfCheck(supabase, row.user_id, { repair: true, source: "cron" });
      selfCheck.push({ userId: row.user_id, issues: r.issues.length, repaired: r.repaired.length });
    } catch (e) {
      selfCheck.push({ userId: row.user_id, error: (e as Error).message });
    }
  }
  for (const r of results) if (r.error) await logAppEvent(supabase, r.userId, { source: "cron", code: "cron.snapshot_failed", message: `Daily check-in with eBay failed: ${r.error}` });
  await purgeOldEvents(supabase);

  // Speed plan: Settings → Listing speed → "Pause all automations" stops
  // every eBay-writing automation below for that seller (one switch).
  const pausedUsers = await pausedAutomationUsers(supabase, rows.map((r) => r.user_id));

  // Automatic offers to watchers (Phase 1). Only when Vercel env
  // AUTO_OFFERS_ENABLED=1; then only for sellers who switched it on in
  // Settings (runAutoOffers re-checks both). Floor/cost protected.
  const autoOffers: Array<{ userId: string; sent?: number; failed?: number; reason?: string }> = [];
  if (autoOffersLive()) {
    for (const row of rows) {
      if (pausedUsers.has(row.user_id)) { autoOffers.push({ userId: row.user_id, reason: "paused" }); continue; }
      try {
        const connection = {
          userId: row.user_id,
          ebayUserId: row.ebay_user_id,
          refreshToken: decryptToken(row.encrypted_refresh_token),
          grantedScopes: (row as { granted_scopes?: string | null }).granted_scopes ?? null,
          policies: {},
        };
        const r = await runAutoOffers({ db: supabase, logDb: supabase, connection }, row.user_id, { send: true });
        autoOffers.push({ userId: row.user_id, sent: r.sent, failed: r.failed, reason: r.reason });
      } catch (e) {
        autoOffers.push({ userId: row.user_id, reason: (e as Error).message });
      }
    }
  }

  // Aging automation (Phase 2): price-drop ladder / markdown sale /
  // promoted listings. Each needs its env switch AND the seller's setting
  // (runAging re-checks both); floor/cost protected.
  const aging: Array<{ userId: string; done?: number; failed?: number; promoted?: number; reason?: string }> = [];
  if (envOn("PRICE_DROPS_ENABLED") || envOn("MARKDOWN_SALES_ENABLED") || envOn("PROMOTED_LISTINGS_ENABLED")) {
    for (const row of rows) {
      if (pausedUsers.has(row.user_id)) { aging.push({ userId: row.user_id, reason: "paused" }); continue; }
      try {
        const connection = {
          userId: row.user_id,
          ebayUserId: row.ebay_user_id,
          refreshToken: decryptToken(row.encrypted_refresh_token),
          grantedScopes: (row as { granted_scopes?: string | null }).granted_scopes ?? null,
          policies: {},
        };
        const r = await runAging({ db: supabase, logDb: supabase, connection }, row.user_id, { send: true });
        aging.push({ userId: row.user_id, done: r.done, failed: r.failed, promoted: r.promoted, reason: r.reason });
      } catch (e) {
        aging.push({ userId: row.user_id, reason: (e as Error).message });
      }
    }
  }

  // Smart relisting (release/v3): setting + SMART_RELIST_ENABLED=1 (runSmartRelist re-checks both).
  const relists: Array<{ userId: string; done?: number; failed?: number; reason?: string }> = [];
  if (smartRelistLive()) {
    for (const row of rows) {
      if (pausedUsers.has(row.user_id)) { relists.push({ userId: row.user_id, reason: "paused" }); continue; }
      try {
        const connection = { userId: row.user_id, ebayUserId: row.ebay_user_id, refreshToken: decryptToken(row.encrypted_refresh_token), grantedScopes: (row as { granted_scopes?: string | null }).granted_scopes ?? null, policies: {} };
        const r = await runSmartRelist({ db: supabase, connection }, row.user_id, { send: true });
        relists.push({ userId: row.user_id, done: r.done, failed: r.failed, reason: r.reason });
        if (r.failed) await logAppEvent(supabase, row.user_id, { source: "cron", level: "warning", code: "relist.failed", message: `Smart relisting: ${r.failed} listing(s) couldn't be relisted — see Settings → Automation.` });
      } catch (e) {
        relists.push({ userId: row.user_id, reason: (e as Error).message });
      }
    }
  }

  // Bundle offers to recent buyers (release/v3): setting + BUNDLE_OFFERS_ENABLED=1 (re-checked inside).
  const bundles: Array<{ userId: string; sent?: number; failed?: number; reason?: string }> = [];
  if (bundleOffersLive()) {
    for (const row of rows) {
      if (pausedUsers.has(row.user_id)) { bundles.push({ userId: row.user_id, reason: "paused" }); continue; }
      try {
        const connection = { userId: row.user_id, ebayUserId: row.ebay_user_id, refreshToken: decryptToken(row.encrypted_refresh_token), grantedScopes: (row as { granted_scopes?: string | null }).granted_scopes ?? null, policies: {} };
        const r = await runBundleOffers({ db: supabase, connection }, row.user_id, { send: true });
        bundles.push({ userId: row.user_id, sent: r.sent, failed: r.failed, reason: r.reason });
      } catch (e) {
        bundles.push({ userId: row.user_id, reason: (e as Error).message });
      }
    }
  }

  // Weekly summary email/push (release/v3): only sellers who turned it on, Mondays.
  const weekly: Array<{ userId: string; email?: boolean; push?: number; skipped?: string }> = [];
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || `https://${req.headers.get("host") ?? "listflow.app"}`;
  for (const row of rows) {
    try {
      weekly.push({ userId: row.user_id, ...(await maybeSendWeekly(supabase, row.user_id, appUrl)) });
    } catch (e) {
      weekly.push({ userId: row.user_id, skipped: (e as Error).message });
    }
  }

  // Weekly backup piggybacks on this daily cron (the free plan's two cron
  // slots are both used). Runs only when the last backup is ~a week old.
  const backup = await maybeRunWeeklyBackup(supabase, {
    force: req.nextUrl.searchParams.get("backup") === "now",
    email: async (file, gz, summary) => {
      const to = process.env.BACKUP_EMAIL_TO;
      if (!to) return false;
      return (await sendBackupEmail({ to, filename: file, content: gz, summary })).success;
    },
  }).catch((e) => ({ ran: false, reason: (e as Error).message }));

  return NextResponse.json({ date: today, results, selfCheck, autoOffers, aging, relists, bundles, weekly, backup });
}
