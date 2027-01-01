// Offers to watchers, quicker to approve (Jan 1, 2027).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "@/test/memory-db";
import { fakeDb } from "@/test/fake-db";
import { refreshWatcherOffers, runOffersAutomation } from "./approvals-cron";
import { runAutoOffers, SEND_LANES } from "./auto-offers-server";
import { offersFirst, offersNeedRecheck, SEND_OFFERS_URL } from "./approvals";
import { attentionItems } from "./attention";
import { notifyProposal } from "./approvals-server";
import { resolveNotifications, routeAlert } from "./notifications";

const service = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase-service", () => ({ getServiceClient: () => { if (!service.client) throw new Error("no key"); return service.client; } }));

const NOW = Date.parse("2026-12-31T17:00:00Z"); // noon in Miami
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const connection = { userId: "u", ebayUserId: null, refreshToken: "r", policies: {} } as never;

function setup(o: { planAgeHours?: number; eligible?: string[] | null; speed?: Row; executing?: boolean; claim?: boolean } = {}) {
  const listings = ["1", "2", "3"];
  const m = memoryDb({
    app_settings: [{ user_id: "u", auto_offers_enabled: true, auto_offers_percent: 10, auto_offers_all_items: true, auto_offers_min_days: 3, auto_offers_repeat_days: 7, automation_default_floor: false, speed_settings: o.speed ?? {} }],
    drafts: listings.map((l) => ({ id: `d${l}`, user_id: "u", ebay_listing_id: l, best_offer_floor: 20, cost_basis: null })),
    automation_proposals: [{ id: "old", user_id: "u", kind: "watcher_offers", status: "open", created_at: hoursAgo(o.planAgeHours ?? 17), expires_at: hoursAgo(-6) }],
    automation_proposal_items: ["1", "2"].map((l) => ({ id: `i${l}`, proposal_id: "old", user_id: "u", ebay_listing_id: l, draft_id: `d${l}`, title: l, action: {}, decision: o.executing ? "approved" : "pending", exec_status: o.executing ? "executing" : null })),
    auto_offer_log: [], price_drop_log: [], notification_queue: [], app_events: [],
  });
  const db = m.db as unknown as { from: unknown; rpc: unknown };
  const rpc = vi.fn(async () => ({ data: o.claim ?? true, error: null }));
  db.rpc = rpc;
  service.client = db;
  const send = vi.fn(async () => ({ ok: true }));
  const ebay = {
    eligible: async () => (o.eligible === null ? null : new Set(o.eligible ?? ["2", "3"])),
    active: async () => listings.map((l) => ({ listingId: l, title: `Tee ${l}`, price: 40, startTime: hoursAgo(24 * 30) })),
    send,
  };
  const open = () => m.tables.automation_proposals.filter((p) => p.status === "open");
  return { db: db as never, ebay, send, open, tables: m.tables, rpc };
}

beforeEach(() => vi.stubEnv("AUTO_OFFERS_ENABLED", "1"));
afterEach(() => { vi.unstubAllEnvs(); service.client = null; });

describe("offers list checked again when Approvals opens", () => {
  it("replaces an old list with who can get an offer now; sends nothing, no new alert", async () => {
    const s = setup();
    expect(await refreshWatcherOffers(s.db, "u", connection, NOW, s.ebay)).toMatchObject({ refreshed: true });
    expect(s.open()).toHaveLength(1);
    const id = s.open()[0].id;
    expect(id).not.toBe("old");
    expect(s.tables.automation_proposal_items.filter((i) => i.proposal_id === id).map((i) => i.ebay_listing_id)).toEqual(["2", "3"]);
    expect(s.send).not.toHaveBeenCalled();
    expect(s.tables.auto_offer_log).toHaveLength(0);
    expect(s.tables.notification_queue).toHaveLength(0);
  });
  it("nobody left to offer to: the old list is closed", async () => {
    const s = setup({ eligible: [] });
    await refreshWatcherOffers(s.db, "u", connection, NOW, s.ebay);
    expect(s.open()).toHaveLength(0);
  });
  it("keeps the list when eBay can't be read, it's recent, paused, being sent, automatic, or another screen is checking", async () => {
    for (const o of [{ eligible: null }, { planAgeHours: 1 }, { speed: { automationsPaused: true } }, { executing: true }, { claim: false }, { speed: { approval: { watcher_offers: "auto" } } }]) {
      const s = setup(o);
      expect((await refreshWatcherOffers(s.db, "u", connection, NOW, s.ebay)).refreshed, JSON.stringify(o)).toBe(false);
      expect(s.open().map((p) => p.id)).toEqual(["old"]);
      expect(s.send).not.toHaveBeenCalled();
    }
  });
  it("never adds an item the seller just left out", async () => {
    const s = setup();
    Object.assign(s.tables.automation_proposal_items[1], { decision: "skipped", decided_at: hoursAgo(1) });
    await refreshWatcherOffers(s.db, "u", connection, NOW, s.ebay);
    expect(s.tables.automation_proposal_items.filter((i) => i.proposal_id === s.open()[0].id).map((i) => i.ebay_listing_id)).toEqual(["3"]);
  });
  it("2 hours is the limit", () => {
    expect(offersNeedRecheck(hoursAgo(1.9), NOW)).toBe(false);
    expect(offersNeedRecheck(hoursAgo(2.1), NOW)).toBe(true);
    expect(offersNeedRecheck("x", NOW)).toBe(false);
  });
});

describe("the evening alert", () => {
  it("has its own alert that opens the offers", async () => {
    const s = setup();
    await notifyProposal(s.db, "u", "watcher_offers", "x", 16);
    await notifyProposal(s.db, "u", "price_drops", "y", 25);
    expect(s.tables.notification_queue.map((r) => [r.type, r.title, r.url])).toEqual([
      ["watcherOffers", "16 offers ready to send", SEND_OFFERS_URL],
      ["approvals", "Price drops: your OK needed", "/approvals"],
    ]);
  });
  it("right away in the evening; held in quiet hours; follows the seller's style", () => {
    const at = (hour: number) => ({ hour, sentToday: 0 });
    expect(routeAlert(resolveNotifications(null), "watcherOffers", at(19))).toBe("now");
    expect(routeAlert(resolveNotifications(null), "approvals", at(19))).toBe("queue");
    expect(routeAlert(resolveNotifications(null), "watcherOffers", at(22))).toBe("queue");
    expect(routeAlert(resolveNotifications({ preset: "once_a_day" }), "watcherOffers", at(19))).toBe("queue");
    expect(routeAlert(resolveNotifications({ preset: "custom", types: { approvals: "off" } }), "watcherOffers", at(19))).toBe("drop");
    expect(routeAlert(resolveNotifications({ preset: "custom", types: { approvals: "off", watcherOffers: "now" } }), "watcherOffers", at(19))).toBe("now");
  });
});

describe("where the offers show", () => {
  it("first on Approvals, the rest in the same order", () => {
    const list = [{ kind: "cover_photos" }, { kind: "price_drops" }, { kind: "watcher_offers" }] as const;
    expect(offersFirst([...list]).map((p) => p.kind)).toEqual(["watcher_offers", "cover_photos", "price_drops"]);
  });
  it("own row on Home that opens them", () => {
    const zero = { toShip: 0, offers: 0, questions: 0, failedListings: 0, draftsNeedPhoto: 0, draftsNeedPrice: 0, stale: 0 };
    expect(attentionItems({ ...zero, watcherOffers: 9, approvals: 25 }).map((i) => [i.key, i.count, i.href])).toEqual([["watcherOffers", 9, SEND_OFFERS_URL], ["approvals", 25, "/approvals"]]);
  });
});

describe("sending several at a time", () => {
  function many(n: number, failLog = false) {
    const ids = Array.from({ length: n }, (_, i) => String(1000 + i));
    const f = fakeDb({
      app_settings: [{ user_id: "u", automation_default_floor: false, auto_offers_enabled: true, auto_offers_percent: 10, auto_offers_all_items: true }],
      drafts: ids.map((l) => ({ id: `d${l}`, user_id: "u", ebay_listing_id: l, best_offer_floor: 20, cost_basis: null })),
      auto_offer_log: [],
    });
    let busy = 0, most = 0;
    const send = vi.fn(async (id: string) => {
      // Recorded before it's sent, so a run cut off half way never sends twice.
      expect(f.inserts.some((i) => i.row.ebay_listing_id === id && i.row.status === "pending")).toBe(true);
      most = Math.max(most, ++busy);
      await new Promise((r) => setTimeout(r, 2));
      busy--;
      return id === "1003" ? { ok: false, error: "no interested buyers" } : { ok: true };
    });
    const logDb = failLog ? { from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: "down" } }) }) }) }) } as never : f.db;
    const ebay = { eligible: async () => new Set(ids), active: async () => ids.map((l) => ({ listingId: l, title: l, price: 40, startTime: hoursAgo(24 * 30) })), send };
    return { deps: { db: f.db, logDb, connection, now: NOW, ebay }, send, most: () => most, ids, f };
  }
  it("each item once, never more than the limit at a time, one failure doesn't stop the rest", async () => {
    const s = many(14);
    const r = await runAutoOffers(s.deps, "u", { send: true });
    expect(s.send.mock.calls.map((c) => c[0]).sort()).toEqual(s.ids);
    expect(s.most()).toBe(SEND_LANES);
    expect([r.sent, r.failed]).toEqual([13, 1]);
    expect(r.failedIds?.map((x) => x.listingId)).toEqual(["1003"]);
  });
  it("only the approved ones go", async () => {
    const s = many(6);
    const r = await runAutoOffers(s.deps, "u", { send: true, only: new Map([["1001", { price: 40, offerPrice: 36 }], ["1002", { price: 41, offerPrice: 36.9 }]]) });
    expect(r.sentIds).toEqual(["1001"]);
    expect(r.staleIds).toEqual(["1002"]);
  });
  it("nothing goes out when it can't be recorded, or the time is up", async () => {
    const a = many(6, true);
    await runAutoOffers(a.deps, "u", { send: true });
    expect(a.send).not.toHaveBeenCalled();
    const b = many(6);
    await runAutoOffers(b.deps, "u", { send: true, deadline: Date.now() - 1 });
    expect(b.send).not.toHaveBeenCalled();
  });
});

describe("the evening run still only asks", () => {
  it("plans, sends nothing by itself", async () => {
    const s = setup();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    const r = await runOffersAutomation(s.db, "u", connection, NOW + 1000, NOW).catch((e: Error) => ({ reason: e.message, sent: undefined }));
    expect(r.sent).toBeUndefined();
    expect(s.tables.auto_offer_log).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
