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
import { runDailyDigest } from "@/lib/daily-digest-server";
import { runSelfCheck } from "@/lib/self-check";
import { logAppEvent, purgeOldEvents } from "@/lib/app-events";
import { AUTOMATION_PARTS, duePartsDetailed, isOffReason, parseSchedule, type AutomationPart } from "@/lib/automation-schedule";

export const runtime = "nodejs";
export const maxDuration = 60;

// Called once in every UTC hour (vercel.json). For each seller it runs the
// parts whose local time has come (src/lib/automation-schedule.ts, migration
// 059), once per local day:
//  * morning (~5 AM): record the active-listing count (read-only eBay call,
//    migration 026), daily sync, self-check, price drops / markdowns /
//    promoted, smart relist, weekly summary.
//  * offers (~7 PM): offers to watchers.
//  * bundles (~8 PM): bundle offers to recent buyers.
// ?part=morning|offers|bundles|all&force=1 runs a part now for everyone
// (manual use with the cron secret). Weekly backup + event purge run on the
// 03:00 UTC call (10 PM in New York), away from every seller's busy hours.
//
// Safety (Dec 9, 2026, review items 1-8):
//  * each part is claimed with one atomic database call
//    (claim_automation_part, migration 060), so two overlapping calls can
//    never both run it;
//  * a part that started but didn't finish (crash, timeout, eBay down) is
//    tried ONE more time, 3+ minutes later, inside its catch-up window;
//    items already handled are skipped by each automation's own log;
//  * every eBay-changing step stops at a deadline well inside the 60 s
//    function limit, and the price drops run first in the morning;
//  * failures land in Settings -> App health (app_events).
const CONCURRENCY = 5;
/** Stop starting new eBay changes this long after the call began. */
const WRITE_BUDGET_MS = 42_000;
/** Skip the daily sync (it's a safety net; the background sync also runs) past this. */
const SYNC_BUDGET_MS = 30_000;
const GLOBAL_UTC_HOUR = 3;


type ConnectionRow = { user_id: string; ebay_user_id: string | null; ebay_eias_token?: string | null; encrypted_refresh_token: string };

async function snapshotOne(
  supabase: ReturnType<typeof getServiceClient>,
  row: ConnectionRow,
  today: string,
  syncBy: number,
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
    // Skipped when the price drops used most of this call's time.
    if (Date.now() < syncBy) await ebayContext.run(connection, async () => {
      const pass = await runSyncPass(supabase, row.user_id, { editLimit: 10 });
      // ...and import listings made in the eBay app (read-only on eBay).
      await importAfterSync(supabase, row.user_id, pass.state, pass.persisted, { budgetMs: 8_000 });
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
  const started = Date.now();
  const deadline = started + WRITE_BUDGET_MS;
  const supabase = getServiceClient();
  const { data: connections, error } = await supabase.from("ebay_connections").select("*");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const allRows: ConnectionRow[] = connections ?? [];
  const now = started;
  const today = new Date(now).toISOString().slice(0, 10);

  // Who is due for what this hour.
  const force = req.nextUrl.searchParams.get("force") === "1";
  const partParam = req.nextUrl.searchParams.get("part");
  const forced: AutomationPart[] = !force ? [] : partParam === "all" ? AUTOMATION_PARTS : AUTOMATION_PARTS.filter((p) => p === partParam);
  type Due = { part: AutomationPart; claim: string; date: string };
  const due = new Map<string, Due[]>();
  const ids = allRows.map((r) => r.user_id);
  const schedRows = new Map<string, Record<string, unknown>>();
  let scheduleUnread = false;
  if (ids.length) {
    const { data: sr, error: sErr } = await supabase.from("app_settings").select("user_id, automation_schedule, automation_last_runs").in("user_id", ids);
    if (sErr) {
      // Without the last-run record we can't tell what already ran today:
      // run nothing this hour rather than risk sending twice.
      scheduleUnread = true;
      for (const id of ids) await logAppEvent(supabase, id, { source: "cron", level: "warning", code: "cron.schedule_unread", message: `Couldn't read automation times (${sErr.message}); automations skipped this hour.` });
    }
    for (const r of sr ?? []) schedRows.set(String(r.user_id), r as Record<string, unknown>);
  }
  for (const row of allRows) {
    if (scheduleUnread && !force) break;
    const r = schedRows.get(row.user_id);
    const schedule = parseSchedule(r?.automation_schedule);
    const last = ((r?.automation_last_runs ?? {}) as Record<string, string>) || {};
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: schedule.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
    const parts: Due[] = force ? forced.map((p) => ({ part: p, claim: p, date: local })) : duePartsDetailed(schedule, last, now);
    if (parts.length) due.set(row.user_id, parts);
  }

  // Claim each part before running it: one atomic update that only succeeds
  // if nobody claimed it for today yet, so an overlapping call can't repeat
  // it. Then note when it started (for the one retry).
  const claim = async (userId: string, key: string, value: string) => {
    const { data, error: e } = await supabase.rpc("claim_automation_part", { p_user: userId, p_part: key, p_date: value });
    return !e && data === true;
  };
  if (!force) {
    for (const [userId, parts] of due) {
      const kept: Due[] = [];
      for (const d of parts) {
        if (await claim(userId, d.claim, d.date)) {
          kept.push(d);
          await claim(userId, `${d.part}At`, new Date().toISOString());
        }
      }
      if (kept.length) due.set(userId, kept); else due.delete(userId);
    }
  }
  const has = (userId: string, p: AutomationPart) => !!due.get(userId)?.some((d) => d.part === p);
  const rowsFor = (p: AutomationPart) => allRows.filter((r) => has(r.user_id, p));
  /** Part finished cleanly -> no retry today. */
  const finished = new Map<string, Set<AutomationPart>>();
  const markDone = (userId: string, p: AutomationPart) => {
    const s = finished.get(userId) ?? new Set<AutomationPart>();
    s.add(p);
    finished.set(userId, s);
  };
  const problems = new Map<string, Set<AutomationPart>>();
  const problem = async (userId: string, p: AutomationPart, code: string, message: string) => {
    const s = problems.get(userId) ?? new Set<AutomationPart>();
    s.add(p);
    problems.set(userId, s);
    await logAppEvent(supabase, userId, { source: "cron", level: "warning", code, message });
  };
  const report = async (userId: string, p: AutomationPart, label: string, r: { failed?: number; reason?: string }) => {
    if (r.reason && !isOffReason(r.reason)) await problem(userId, p, `automation.${p}_stopped`, `${label}: ${r.reason}`);
    if (r.failed) await logAppEvent(supabase, userId, { source: "cron", level: "warning", code: `automation.${p}_failed`, message: `${label}: ${r.failed} item(s) didn't go through. They'll be tried again next time.` });
  };

  const morningRows = rowsFor("morning");
  // Speed plan: Settings → Listing speed → "Pause all automations" stops
  // every eBay-writing automation below for that seller (one switch). If the
  // switch can't be read, the seller counts as paused.
  const pausedUsers = await pausedAutomationUsers(supabase, [...due.keys()]);
  const connectionOf = (row: ConnectionRow) => ({
    userId: row.user_id,
    ebayUserId: row.ebay_user_id,
    refreshToken: decryptToken(row.encrypted_refresh_token),
    grantedScopes: (row as { granted_scopes?: string | null }).granted_scopes ?? null,
    policies: {},
  });

  // Aging automation (Phase 2): price-drop ladder / markdown sale /
  // promoted listings — FIRST in the morning so the time limit never cuts
  // it short. Each needs its env switch AND the seller's setting (runAging
  // re-checks both); floor/cost protected; stops at the deadline.
  const aging: Array<{ userId: string; done?: number; failed?: number; promoted?: number; reason?: string }> = [];
  const agingOn = envOn("PRICE_DROPS_ENABLED") || envOn("MARKDOWN_SALES_ENABLED") || envOn("PROMOTED_LISTINGS_ENABLED");
  for (const row of morningRows) {
    if (!agingOn) break;
    if (pausedUsers.has(row.user_id)) { aging.push({ userId: row.user_id, reason: "paused" }); continue; }
    try {
      const r = await runAging({ db: supabase, logDb: supabase, connection: connectionOf(row) }, row.user_id, { send: true, deadline });
      aging.push({ userId: row.user_id, done: r.done, failed: r.failed, promoted: r.promoted, reason: r.reason });
      await report(row.user_id, "morning", "Price drops", r);
    } catch (e) {
      aging.push({ userId: row.user_id, reason: (e as Error).message });
      await problem(row.user_id, "morning", "automation.morning_error", `Price drops stopped: ${(e as Error).message}`);
    }
  }

  // Smart relisting (release/v3): setting + SMART_RELIST_ENABLED=1 (runSmartRelist re-checks both).
  const relists: Array<{ userId: string; done?: number; failed?: number; reason?: string }> = [];
  if (smartRelistLive()) {
    for (const row of morningRows) {
      if (pausedUsers.has(row.user_id)) { relists.push({ userId: row.user_id, reason: "paused" }); continue; }
      try {
        const r = await runSmartRelist({ db: supabase, connection: connectionOf(row) }, row.user_id, { send: true, deadline });
        relists.push({ userId: row.user_id, done: r.done, failed: r.failed, reason: r.reason });
        await report(row.user_id, "morning", "Smart relisting", r);
      } catch (e) {
        relists.push({ userId: row.user_id, reason: (e as Error).message });
        await problem(row.user_id, "morning", "automation.morning_error", `Smart relisting stopped: ${(e as Error).message}`);
      }
    }
  }

  // Read-only check-in + daily sync, a few sellers at a time; one seller's
  // failure never stops the others.
  const results: Array<{ userId: string; activeCount?: number; error?: string }> = [];
  let cursor = 0;
  async function worker() {
    while (cursor < morningRows.length) {
      const row = morningRows[cursor++];
      results.push(await snapshotOne(supabase, row, today, started + SYNC_BUDGET_MS));
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, morningRows.length) }, () => worker()));
  for (const r of results) if (r.error) await logAppEvent(supabase, r.userId, { source: "cron", code: "cron.snapshot_failed", message: `Daily check-in with eBay failed: ${r.error}` });

  // Daily self-check (Dec 2026): Listflow's own data only, never eBay.
  // Repairs only unambiguous cases (e.g. links a draft that's live on eBay);
  // everything else shows in Settings -> App health.
  const selfCheck: Array<{ userId: string; issues?: number; repaired?: number; error?: string }> = [];
  for (const row of morningRows) {
    try {
      const r = await runSelfCheck(supabase, row.user_id, { repair: true, source: "cron" });
      selfCheck.push({ userId: row.user_id, issues: r.issues.length, repaired: r.repaired.length });
    } catch (e) {
      selfCheck.push({ userId: row.user_id, error: (e as Error).message });
    }
  }

  // Weekly summary email/push (release/v3): only sellers who turned it on, Mondays.
  const weekly: Array<{ userId: string; email?: boolean; push?: number; skipped?: string }> = [];
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || `https://${req.headers.get("host") ?? "listflow.app"}`;
  for (const row of morningRows) {
    try {
      weekly.push({ userId: row.user_id, ...(await maybeSendWeekly(supabase, row.user_id, appUrl)) });
    } catch (e) {
      weekly.push({ userId: row.user_id, skipped: (e as Error).message });
    }
  }
  for (const row of morningRows) if (!problems.get(row.user_id)?.has("morning")) markDone(row.user_id, "morning");

  // Automatic offers to watchers (Phase 1). Only when Vercel env
  // AUTO_OFFERS_ENABLED=1; then only for sellers who switched it on in
  // Settings (runAutoOffers re-checks both). Floor/cost protected; items
  // whose price dropped in the last day wait.
  const autoOffers: Array<{ userId: string; sent?: number; failed?: number; reason?: string }> = [];
  for (const row of rowsFor("offers")) {
    if (!autoOffersLive()) { markDone(row.user_id, "offers"); continue; }
    if (pausedUsers.has(row.user_id)) { autoOffers.push({ userId: row.user_id, reason: "paused" }); markDone(row.user_id, "offers"); continue; }
    try {
      const r = await runAutoOffers({ db: supabase, logDb: supabase, connection: connectionOf(row) }, row.user_id, { send: true, deadline });
      autoOffers.push({ userId: row.user_id, sent: r.sent, failed: r.failed, reason: r.reason });
      await report(row.user_id, "offers", "Offers to watchers", r);
    } catch (e) {
      autoOffers.push({ userId: row.user_id, reason: (e as Error).message });
      await problem(row.user_id, "offers", "automation.offers_error", `Offers to watchers stopped: ${(e as Error).message}`);
    }
    if (!problems.get(row.user_id)?.has("offers")) markDone(row.user_id, "offers");
  }

  // Bundle offers to recent buyers (release/v3): setting + BUNDLE_OFFERS_ENABLED=1 (re-checked inside).
  const bundles: Array<{ userId: string; sent?: number; failed?: number; reason?: string }> = [];
  for (const row of rowsFor("bundles")) {
    if (!bundleOffersLive()) { markDone(row.user_id, "bundles"); continue; }
    if (pausedUsers.has(row.user_id)) { bundles.push({ userId: row.user_id, reason: "paused" }); markDone(row.user_id, "bundles"); continue; }
    try {
      const r = await runBundleOffers({ db: supabase, connection: connectionOf(row) }, row.user_id, { send: true, deadline });
      bundles.push({ userId: row.user_id, sent: r.sent, failed: r.failed, reason: r.reason });
      await report(row.user_id, "bundles", "Bundle messages", r);
    } catch (e) {
      bundles.push({ userId: row.user_id, reason: (e as Error).message });
      await problem(row.user_id, "bundles", "automation.bundles_error", `Bundle messages stopped: ${(e as Error).message}`);
    }
    if (!problems.get(row.user_id)?.has("bundles")) markDone(row.user_id, "bundles");
  }

  // Record finished parts so they aren't retried.
  for (const [userId, parts] of finished) {
    for (const p of parts) {
      const d = due.get(userId)?.find((x) => x.part === p);
      if (d && !force) await claim(userId, `${p}Done`, d.date);
    }
  }

  // Event purge + weekly backup piggyback on the 03:00 UTC call. The backup
  // runs only when the last one is ~a week old.
  const globalHour = new Date(now).getUTCHours() === GLOBAL_UTC_HOUR || (force && partParam === "all");
  if (globalHour) await purgeOldEvents(supabase);
  const backup = !globalHour && req.nextUrl.searchParams.get("backup") !== "now" ? { ran: false, reason: "not the backup hour" } : await maybeRunWeeklyBackup(supabase, {
    force: req.nextUrl.searchParams.get("backup") === "now",
    email: async (file, gz, summary) => {
      const to = process.env.BACKUP_EMAIL_TO;
      if (!to) return false;
      return (await sendBackupEmail({ to, filename: file, content: gz, summary })).success;
    },
  }).catch((e) => ({ ran: false, reason: (e as Error).message }));

  // Daily email digest (Settings → Email alerts): each seller's chosen hour,
  // once a day (claimed in the database). Skipped if this call is already
  // near its time limit; logged so it isn't silent.
  let digest: unknown = { skipped: "out of time" };
  if (Date.now() - started < 45_000) {
    digest = await runDailyDigest(supabase).catch((e) => ({ error: (e as Error).message }));
  }

  const dueSummary = [...due].map(([userId, d]) => ({ userId, parts: d.map((x) => x.claim) }));
  return NextResponse.json({ date: today, due: dueSummary, results, selfCheck, autoOffers, aging, relists, bundles, weekly, backup, digest, ms: Date.now() - started });
}
