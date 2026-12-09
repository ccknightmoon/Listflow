import { describe, it, expect, vi, afterEach } from "vitest";
import { planRelists, type RelistItem } from "./smart-relist";
import { SMART_RELIST_DEFAULT } from "./v3-settings";
import { runSmartRelist } from "./smart-relist-server";

const NOW = Date.parse("2026-12-01T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const it0 = (id: string, over: Partial<RelistItem> = {}): RelistItem => ({ listingId: id, title: `Item ${id}`, price: 30, listedAt: daysAgo(90), watchCount: 0, floor: 20, cost: 5, draftId: `d${id}`, ...over });
const S = { ...SMART_RELIST_DEFAULT, enabled: true };

describe("smart relist plan", () => {
  it("only 60+ day items with no watchers/offers/sales, price at/above floor and cost", () => {
    const p = planRelists(S, [
      it0("ok"), it0("new", { listedAt: daysAgo(20) }), it0("watched", { watchCount: 3 }), it0("offer", { hasPendingOffer: true }),
      it0("under", { price: 15, floor: 20 }), it0("undercost", { price: 4, floor: null, cost: 5 }), it0("noprice", { price: null }), it0("sold", { quantitySold: 1 }),
    ], new Map(), NOW);
    expect(p.relist.map((x) => x.listingId)).toEqual(["ok"]);
    const why = Object.fromEntries(p.skipped.map((x) => [x.listingId, x.reason]));
    expect(why).toMatchObject({ new: "too_new", watched: "watchers", offer: "offer_pending", under: "below_floor_or_cost", undercost: "below_floor_or_cost", noprice: "no_price", sold: "has_sales" });
  });
  it("never twice within minDays (by draft or listing id), oldest first, capped per run", () => {
    const last = new Map([["da", NOW - 10 * 86_400_000]]);
    const p = planRelists({ ...S, maxPerRun: 2 }, [it0("a"), it0("b", { listedAt: daysAgo(200) }), it0("c", { listedAt: daysAgo(100) }), it0("d", { listedAt: daysAgo(70) })], last, NOW);
    expect(p.relist.map((x) => x.listingId)).toEqual(["b", "c"]);
    expect(p.skipped.find((x) => x.listingId === "a")?.reason).toBe("recently_relisted");
    expect(p.skipped.find((x) => x.listingId === "d")?.reason).toBe("limit");
  });
});

// Minimal fake DB for the runner.
function fakeDb(settings: unknown) {
  const inserted: unknown[] = [];
  const updated: unknown[] = [];
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    const self = new Proxy(q, {
      get(_t, k) {
        if (k === "maybeSingle") return async () => ({ data: table === "app_settings" ? { smart_relist: settings } : null, error: null });
        if (k === "then") return (res: (v: unknown) => void) => res({ data: table === "drafts" ? [{ id: "d1", ebay_listing_id: "111111111", best_offer_floor: 20, cost_basis: 5 }] : [], error: null });
        if (k === "insert") return (row: unknown) => {
          inserted.push(row);
          const done = { data: { id: `log-${inserted.length}` }, error: null };
          const c = { select: () => c, single: async () => done, then: (r: (v: unknown) => void) => r({ error: null }) };
          return c;
        };
        if (k === "update") return (row: unknown) => { updated.push(row); return self; };
        return () => self;
      },
    });
    return self;
  };
  return { db: { from: chain } as never, inserted, updated };
}

describe("smart relist runner", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ebay = () => ({
    active: vi.fn(async () => [{ listingId: "111111111", title: "Old tee", price: 30, startTime: daysAgo(90), watchCount: 0 }]),
    end: vi.fn(async () => ({ success: true })),
    relist: vi.fn(async () => ({ success: true, newItemId: "222222222" })),
  });
  const conn = { userId: "u", ebayUserId: null, refreshToken: "x", policies: {} };
  it("OFF by default: send does nothing without the setting AND the env switch", async () => {
    const e = ebay();
    const r1 = await runSmartRelist({ db: fakeDb({ enabled: true }).db, connection: conn, now: NOW, ebay: e }, "u", { send: true });
    expect(r1.done).toBe(0);
    vi.stubEnv("SMART_RELIST_ENABLED", "1");
    const r2 = await runSmartRelist({ db: fakeDb(null).db, connection: conn, now: NOW, ebay: e }, "u", { send: true });
    expect(r2.done).toBe(0);
    expect(e.end).not.toHaveBeenCalled();
  });
  it("preview is read-only", async () => {
    const e = ebay();
    const r = await runSmartRelist({ db: fakeDb({ enabled: false }).db, connection: conn, now: NOW, ebay: e }, "u", { send: false });
    expect(r.plan?.relist).toHaveLength(1);
    expect(e.end).not.toHaveBeenCalled();
    expect(e.relist).not.toHaveBeenCalled();
  });
  it("on: ends, relists, re-links the item and logs it", async () => {
    vi.stubEnv("SMART_RELIST_ENABLED", "1");
    const e = ebay();
    const f = fakeDb({ enabled: true });
    const r = await runSmartRelist({ db: f.db, connection: conn, now: NOW, ebay: e }, "u", { send: true });
    expect(r).toMatchObject({ done: 1, failed: 0 });
    expect(f.updated[0]).toMatchObject({ ebay_listing_id: "222222222" });
    expect(f.inserted[0]).toMatchObject({ kind: "smart_relist", ebay_listing_id: "111111111" });
  });
});
