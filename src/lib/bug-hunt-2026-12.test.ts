// Dec 2026 bug hunt: one test per bug fixed + the new safeguards.
import { homeNotices } from "@/lib/home-notices";
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { memoryDb } from "@/test/memory-db";

const { state } = vi.hoisted(() => ({ state: { db: null as unknown } }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ user: { id: "u1" }, supabase: state.db, unauthorized: null as null | NextResponse }),
}));
vi.mock("@/lib/jobs/supabase-store", () => ({ serviceDb: () => state.db }));

import { PATCH } from "@/app/api/drafts/[id]/route";
import { GET as STATUS } from "@/app/api/drafts/status/route";
import { POST as REPORT } from "@/app/api/errors/route";
import { POST as FIX, GET as HEALTH } from "@/app/api/app-health/route";
import { checkRecovery, serverVersions, type BatchRecoverySnapshot } from "@/lib/batch-recovery";
import { readImportSettings } from "@/lib/ebay-import-state";
import { findIssues, runSelfCheck, type CheckInput } from "@/lib/self-check";
import { cleanEventText, isRepeat, logAppEvent, purgeOldEvents } from "@/lib/app-events";
import { friendlyHttpError, isStaleAppError, networkErrorMessage } from "@/lib/friendly-errors";
import { importAfterSync } from "@/lib/ebay-auto-import-sync";

const U = "u1";
const A = "6dbf996a-f066-459c-963c-91d578081875";
const B = "1c2d3e4f-0000-4000-8000-000000000002";
const src = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const settingsUnique = [{ table: "app_settings", cols: ["user_id"], name: "app_settings_pkey" }];

let m: ReturnType<typeof memoryDb>;
beforeEach(() => {
  m = memoryDb({
    drafts: [
      { id: A, user_id: U, title: "Carhartt Jacket Brown L", custom_sku: "1656", ebay_listing_id: null, ebay_listed_at: null, updated_at: "2026-11-30T10:00:00Z" },
      { id: B, user_id: U, title: "UFC Graphic Tee XL", custom_sku: null, ebay_listing_id: null, ebay_listed_at: null, updated_at: "2026-11-25T06:55:19Z" },
    ],
    app_settings: [{ user_id: U }],
    app_events: [],
    ebay_connections: [{ user_id: U }],
  }, { unique: settingsUnique });
  state.db = m.db;
});

describe("bug: a recovered batch on the phone could overwrite edits made on the Mac", () => {
  const snap = (over: Partial<BatchRecoverySnapshot> = {}): BatchRecoverySnapshot => ({
    step: "results", photos: [{}, {}], groups: [[0], [1]], results: [{ suggestedTitle: "a" }, { suggestedTitle: "b" }],
    customPrices: {}, customSkus: {}, draftIds: { 0: A, 1: B }, ...over,
  });
  it("status route returns each row's version", async () => {
    const res = await STATUS(new Request(`http://x/api/drafts/status?ids=${A}`) as never);
    expect((await res.json()).items[0]).toMatchObject({ id: A, exists: true, updatedAt: "2026-11-30T10:00:00Z" });
  });
  it("recovery keeps the server versions; deleted-elsewhere items aren't 'unfinished'", () => {
    const c = checkRecovery(snap(), [{ id: A, exists: true, ebayListingId: null, updatedAt: "v-A" }, { id: B, exists: false, ebayListingId: null }]);
    expect(c?.versions).toEqual({ 0: "v-A" });
    expect(c?.removed).toEqual([1]);
    expect(c?.unfinished).toBe(1);
    expect(checkRecovery(snap(), [{ id: A, exists: false, ebayListingId: null }, { id: B, exists: false, ebayListingId: null }])).toBeNull();
    expect(serverVersions({ 0: A }, null)).toEqual({ versions: {}, removed: [] });
  });
  it("a save carrying an old version is refused (409) and the newer edit stays", async () => {
    const res = await PATCH(new Request(`http://x/api/drafts/${A}`, { method: "PATCH", body: JSON.stringify({ title: "OLD phone copy", expectedUpdatedAt: "2026-11-29T00:00:00Z", onlyIfDraft: true }) }) as never, { params: Promise.resolve({ id: A }) });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/another device/);
    expect(m.tables.drafts[0].title).toBe("Carhartt Jacket Brown L");
  });
  it("Batch upload seeds the versions and never re-saves a deleted item", () => {
    const page = src("src/app/batch-upload/page.tsx");
    expect(page).toContain("draftUpdatedAt.current[Number(k)] = v");
    expect(page).toContain("removedRef.current[index]");
    expect(page).toMatch(/listedRef\.current\[i\] \|\| removedRef\.current\[i\]/);
  });
});

describe("bug: no app_settings row = auto-import 'busy' forever", () => {
  it("readImportSettings creates the row", async () => {
    m.tables.app_settings = [];
    const s = await readImportSettings(m.db, U);
    expect(s.enabled).toBe(true);
    expect(m.tables.app_settings.map((r) => r.user_id)).toEqual([U]);
  });
});

describe("bug: import crashes were silent", () => {
  it("importAfterSync logs a plain-English event", async () => {
    const real = m.db as unknown as { from: (t: string) => unknown };
    const broken = { from: (t: string) => (t === "app_events" ? real.from(t) : (() => { throw new Error("boom"); })()) } as never;
    const r = await importAfterSync(broken, U, { lastRunAt: null, lastChangeAt: null, lastError: null, unlinked: [] }, true);
    expect(r.status).toBeNull();
    expect(m.tables.app_events[0]).toMatchObject({ code: "import.crashed", level: "error" });
    expect(String(m.tables.app_events[0].message)).toContain("boom");
  });
});

describe("self-check", () => {
  const base = (over: Partial<CheckInput> = {}): CheckInput => ({
    drafts: [], sync: { lastRunAt: "2026-12-01T08:00:00Z", lastChangeAt: null, lastError: null, unlinked: [] }, importState: null, importEnabled: true,
    connected: true, hasSettingsRow: true, leaseUntil: null, trashOverdue: 0, now: Date.parse("2026-12-01T12:00:00Z"), ...over,
  });
  it("healthy store -> no issues", () => expect(findIssues(base()).issues).toEqual([]));
  it("finds duplicates, missing dates, stale alerts, stuck sync", () => {
    const d = (id: string, listing: string | null, sku: string | null, title = id) => ({ id, title, custom_sku: sku, ebay_listing_id: listing, ebay_listed_at: null, updated_at: null });
    const r = findIssues(base({
      drafts: [d("a", "1", "10"), d("b", "1", "10"), d("c", null, null)],
      sync: { lastRunAt: "2026-11-28T00:00:00Z", lastChangeAt: null, lastError: "eBay answered 503", unlinked: [{ listingId: "1", title: "x", seenAt: "" }] },
      hasSettingsRow: false, trashOverdue: 2, leaseUntil: "2026-12-03T00:00:00Z",
    }));
    expect(r.issues.map((i) => i.code).sort()).toEqual(["dup_listing", "dup_sku", "import_lease_stuck", "listed_no_date", "no_settings_row", "stale_unlinked", "sync_error", "sync_stale", "trash_overdue"]);
    expect(r.repairs.map((x) => x.kind).sort()).toEqual(["clear_lease", "drop_unlinked", "settings_row"]);
  });
  it("links a draft only when exactly one draft and one eBay listing share the title", () => {
    const d = (id: string, title: string) => ({ id, title, custom_sku: null, ebay_listing_id: null, ebay_listed_at: null, updated_at: null });
    const u = (listingId: string, title: string) => ({ listingId, title, seenAt: "2026-12-01T09:00:00Z" });
    const one = findIssues(base({ drafts: [d("a", "Carhartt Jacket  Brown L")], sync: { ...base().sync!, unlinked: [u("168000000001", "carhartt jacket brown l")] } }));
    expect(one.repairs).toEqual([{ kind: "link", draftId: "a", listingId: "168000000001", title: "carhartt jacket brown l", seenAt: "2026-12-01T09:00:00Z", auto: false }]);
    const twoDrafts = findIssues(base({ drafts: [d("a", "Tee"), d("b", "Tee")], sync: { ...base().sync!, unlinked: [u("1", "Tee")] } }));
    expect(twoDrafts.repairs).toEqual([]);
    const twoListings = findIssues(base({ drafts: [d("a", "Tee")], sync: { ...base().sync!, unlinked: [u("1", "Tee"), u("2", "Tee")] } }));
    expect(twoListings.repairs).toEqual([]);
  });
  it("the daily run doesn't link by title unless the draft was saved just before (two identical shirts)", async () => {
    m.tables.drafts[0].updated_at = "2026-11-01T00:00:00Z";
    m.tables.app_settings[0].ebay_sync_state = { lastRunAt: "2026-12-01T08:00:00Z", lastChangeAt: null, lastError: null, unlinked: [{ listingId: "168878359987", title: "Carhartt Jacket Brown L", seenAt: "2026-12-01T08:00:00Z" }] };
    const daily = await runSelfCheck(m.db, U, { repair: true, now: Date.parse("2026-12-01T12:00:00Z") });
    expect(daily.repaired).toEqual([]);
    expect(daily.issues.map((i) => i.code)).toContain("listed_still_draft");
    expect(m.tables.drafts[0].ebay_listing_id).toBeNull();
    const tapped = await runSelfCheck(m.db, U, { repair: true, only: ["listed_still_draft"], now: Date.parse("2026-12-01T12:00:00Z") });
    expect(tapped.repaired).toHaveLength(1);
    expect(m.tables.drafts[0].ebay_listing_id).toBe("168878359987");
  });
  it("repair links the stuck draft (Listflow DB only), clears the alert, logs it", async () => {
    m.tables.app_settings[0].ebay_sync_state = { lastRunAt: "2026-12-01T08:00:00Z", lastChangeAt: null, lastError: null, unlinked: [{ listingId: "168878359987", title: "Carhartt Jacket Brown L", seenAt: "2026-12-01T08:00:00Z" }] };
    const r = await runSelfCheck(m.db, U, { repair: true, now: Date.parse("2026-12-01T12:00:00Z") });
    expect(r.repaired[0]).toMatch(/Linked "Carhartt Jacket Brown L"/);
    expect(m.tables.drafts[0]).toMatchObject({ ebay_listing_id: "168878359987", ebay_listed_at: "2026-12-01T08:00:00Z" });
    expect((m.tables.app_settings[0].ebay_sync_state as { unlinked: unknown[] }).unlinked).toEqual([]);
    expect(r.issues).toEqual([]);
    expect(m.tables.app_events.map((e) => e.code)).toContain("self_check.repaired");
    expect(m.tables.app_settings[0].self_check_state).toMatchObject({ repaired: r.repaired });
  });
  it("App health Fix only accepts known safe repairs", async () => {
    const bad = await FIX(new Request("http://x/api/app-health", { method: "POST", body: JSON.stringify({ fix: "dup_listing" }) }) as never);
    expect(bad.status).toBe(400);
    const ok = await FIX(new Request("http://x/api/app-health", { method: "POST", body: JSON.stringify({ fix: "no_settings_row" }) }) as never);
    expect(ok.status).toBe(200);
  });
  it("Home summary counts error-level problems (self-check + last 24 h)", async () => {
    m.tables.app_settings[0].self_check_state = { checkedAt: "2026-12-01T08:20:00Z", issues: [{ level: "error" }, { level: "warning" }] };
    m.tables.app_events.push({ user_id: U, created_at: new Date().toISOString(), level: "error", code: "x", message: "y", source: "server" });
    const res = await HEALTH(new Request("http://x/api/app-health?summary=1") as never);
    expect((await res.json()).problems).toBe(2);
    expect(src("src/app/dashboard/page.tsx")).toContain("useHomeNotices()");
    expect(homeNotices({ health: { problems: 2, latest: "x" } })[0]).toMatchObject({ label: "Listflow found 2 problems", href: "/settings#app-health", dismissible: true });
  });
  it("runs from the daily cron", () => {
    const cron = src("src/app/api/cron/snapshot-listings/route.ts");
    expect(cron).toContain("runSelfCheck(supabase, row.user_id, { repair: true");
    expect(cron).toContain("purgeOldEvents(supabase)");
  });
});

describe("error log", () => {
  it("strips tokens/emails and trims", () => {
    expect(cleanEventText("Bearer abc.def-123 failed for sel@example.com")).toBe("Bearer [hidden] failed for [email]");
    expect(cleanEventText("x".repeat(600))).toHaveLength(500);
  });
  it("drops repeats within 10 minutes", () => {
    const now = Date.parse("2026-12-01T12:00:00Z");
    expect(isRepeat([{ code: "c", message: "m", created_at: "2026-12-01T11:55:00Z" }], { code: "c", message: "m" }, now)).toBe(true);
    expect(isRepeat([{ code: "c", message: "m", created_at: "2026-12-01T11:40:00Z" }], { code: "c", message: "m" }, now)).toBe(false);
  });
  it("browser reports land in the log; a repeat doesn't", async () => {
    const post = () => REPORT(new Request("http://x/api/errors", { method: "POST", body: JSON.stringify({ code: "crash", message: "TypeError: x is undefined" }) }) as never);
    expect(await (await post()).json()).toEqual({ logged: true });
    expect(await (await post()).json()).toMatchObject({ logged: false, reason: "repeat" });
    expect(m.tables.app_events).toHaveLength(1);
    expect(m.tables.app_events[0]).toMatchObject({ user_id: U, source: "client", code: "client.crash" });
  });
  it("purges events older than 30 days; logging never throws", async () => {
    m.tables.app_events = [{ user_id: U, created_at: "2026-10-01T00:00:00Z" }, { user_id: U, created_at: "2026-11-30T00:00:00Z" }];
    await purgeOldEvents(m.db, Date.parse("2026-12-01T00:00:00Z"));
    expect(m.tables.app_events).toHaveLength(1);
    expect(await logAppEvent({ from: () => { throw new Error("no table"); } } as never, U, { source: "server", code: "x", message: "y" })).toBe(false);
  });
});

describe("clear messages instead of 'Request failed with status 504' / 'Load failed'", () => {
  it("keeps our own sentences, translates the rest", () => {
    expect(friendlyHttpError(409, "That SKU is already used by another draft.")).toBe("That SKU is already used by another draft.");
    expect(friendlyHttpError(504, null)).toMatch(/took too long.*Retry/);
    expect(friendlyHttpError(502, "<!DOCTYPE html>")).toMatch(/Retry/);
    expect(friendlyHttpError(500, "Request failed with status 500")).toMatch(/App health/);
    expect(networkErrorMessage(new TypeError("Load failed"))).toMatch(/No connection/);
    expect(networkErrorMessage(new TypeError("Failed to fetch"))).toMatch(/No connection/);
  });
  it("spots an outdated app after a deploy", () => {
    expect(isStaleAppError({ name: "ChunkLoadError", message: "Loading chunk 12 failed" })).toBe(true);
    expect(isStaleAppError(new Error("x is undefined"))).toBe(false);
  });
});

describe("client errors are actually reported", () => {
  it("Sentry browser init lives in instrumentation-client (Turbopack ignores sentry.client.config)", () => {
    expect(fs.existsSync(path.join(process.cwd(), "sentry.client.config.ts"))).toBe(false);
    const c = src("src/instrumentation-client.ts");
    expect(c).toContain("loadSentry");
    expect(c).toContain('addEventListener("unhandledrejection"');
    // Dec 4 perf pass: never preloaded (~180 KB gz); the first reported error loads it.
    expect(c).not.toContain("requestIdleCallback");
    expect(src("src/lib/report-error.ts")).toContain("captureLazy(");
    const lazy = src("src/lib/sentry-lazy.ts");
    expect(lazy).toContain("NEXT_PUBLIC_SENTRY_DSN");
    expect(lazy).toContain("S.init(");
    // No page imports the SDK up front any more (it's ~35 KB gzipped).
    for (const p of ["src/app/global-error.tsx", "src/lib/report-error.ts", "src/app/error.tsx", "src/instrumentation-client.ts"]) expect(src(p)).not.toContain('from "@sentry/nextjs"');
  });
  it("a crashed screen has its own error page with Retry; apiFetch reports 5xx", () => {
    expect(src("src/app/error.tsx")).toContain("Retry");
    expect(src("src/lib/api.ts")).toContain("reportClientError(\"api.failed\"");
  });
  it("failed loads keep a Retry card instead of an empty 'all caught up' list", () => {
    for (const p of ["src/app/ship/page.tsx", "src/app/offers/page.tsx", "src/app/messages/page.tsx", "src/app/sales/page.tsx"]) expect(src(p)).toContain("<LoadFailed");
  });
});
