// Dec 2026 bug hunt: eBay-app edits on more listings than one pass may read
// (GetItem budget 10/15/25) were dropped for good -- the sync window moved on.
// Now the rest is carried over (pendingEdits) and read first next time.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { memoryDb } from "@/test/memory-db";

const { trading } = vi.hoisted(() => ({ trading: { body: "" } }));
vi.mock("@/lib/ebay-inventory", () => ({ tradingRequest: async () => ({ status: 200, body: trading.body }) }));
vi.mock("@/lib/ebay-sync", () => ({ syncDraftWithEbay: vi.fn(async () => ({ status: "updated" })) }));
vi.mock("@/lib/ebay-listings", () => ({ invalidateListings: vi.fn() }));
vi.mock("@/lib/sales-feed-cache", () => ({ invalidateSalesFeed: vi.fn() }));
vi.mock("@/lib/dashboard-summary", () => ({ invalidateDashboardSummary: vi.fn() }));

import { planEdits, parseState, runSyncPass, readSyncState } from "./ebay-auto-sync";
import { syncDraftWithEbay } from "@/lib/ebay-sync";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const item = (id: string) => `<Item><ItemID>${id}</ItemID><SellingStatus><ListingStatus>Active</ListingStatus><QuantitySold>0</QuantitySold></SellingStatus><Title>T${id}</Title></Item>`;
const events = (ids: string[]) => `<?xml version="1.0"?><GetSellerEventsResponse><Ack>Success</Ack><ItemArray>${ids.map(item).join("")}</ItemArray></GetSellerEventsResponse>`;
const ids = Array.from({ length: 30 }, (_, i) => String(168000000000 + i));

describe("planEdits", () => {
  it("pending first, no repeats, skips sold/ended, splits at the limit", () => {
    expect(planEdits(["3", "1"], ["1", "2", "4"], new Set(["4"]), 2)).toEqual({ now: ["3", "1"], later: ["2"] });
    expect(planEdits([], ["1"], new Set(), 0)).toEqual({ now: [], later: ["1"] });
  });
  it("parseState keeps valid pendingEdits only", () => {
    expect(parseState({ unlinked: [], pendingEdits: ["168000000001", "x", 5] }).pendingEdits).toEqual(["168000000001"]);
    expect(parseState({ unlinked: [] }).pendingEdits).toBeUndefined();
  });
});

describe("runSyncPass carries over edits it had no budget for", () => {
  let m: ReturnType<typeof memoryDb>;
  beforeEach(() => {
    vi.mocked(syncDraftWithEbay).mockClear();
    m = memoryDb({
      drafts: ids.map((id, i) => ({ id: `d${i}`, user_id: "u1", ebay_listing_id: id })),
      app_settings: [{ user_id: "u1", ebay_sync_state: null, ebay_events_synced_at: null }],
    });
  });
  it("30 edited listings, limit 10: 10 now, 20 next pass, 0 lost", async () => {
    trading.body = events(ids);
    const a = await runSyncPass(m.db, "u1", { now: NOW, editLimit: 10 });
    expect(a.summary?.edited).toBe(10);
    expect(a.state.pendingEdits).toHaveLength(20);
    // Next pass: eBay reports nothing new, the 20 still get read.
    trading.body = events([]);
    const b = await runSyncPass(m.db, "u1", { now: NOW + 5 * 60_000, editLimit: 15 });
    expect(b.summary?.edited).toBe(15);
    const c = await runSyncPass(m.db, "u1", { now: NOW + 10 * 60_000, editLimit: 15 });
    expect(c.summary?.edited).toBe(5);
    expect(c.state.pendingEdits).toBeUndefined();
    const read = vi.mocked(syncDraftWithEbay).mock.calls.map((x) => x[2]);
    expect(new Set(read).size).toBe(30);
  });
});

describe("edits read 3 at a time inside a time budget (Dec 4 perf pass)", () => {
  it("runs at most 3 GetItem re-reads at once; items past the budget go back to the FRONT of the carry-over", async () => {
    let inFlight = 0, peak = 0;
    vi.mocked(syncDraftWithEbay).mockImplementation(async () => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight--; return { status: "updated" } as never; });
    const m = memoryDb({
      drafts: ids.map((id, i) => ({ id: `d${i}`, user_id: "u1", ebay_listing_id: id })),
      app_settings: [{ user_id: "u1", ebay_sync_state: null, ebay_events_synced_at: null }],
    });
    trading.body = events(ids);
    const a = await runSyncPass(m.db, "u1", { now: NOW, editLimit: 24 });
    expect(peak).toBe(3);
    expect(a.summary?.edited).toBe(24);
    expect(a.state.pendingEdits).toHaveLength(6);
    // Budget: the clock jumps past it after the first 3 have started.
    trading.body = events(ids);
    let t = 0;
    const b = await runSyncPass(m.db, "u1", { now: NOW + 5 * 60_000, editLimit: 24, editBudgetMs: 10, clock: () => (t += 4) });
    expect(b.summary!.edited).toBeLessThan(24);
    expect((b.state.pendingEdits ?? []).length).toBe(30 - b.summary!.edited);
    vi.mocked(syncDraftWithEbay).mockReset();
    vi.mocked(syncDraftWithEbay).mockImplementation(async () => ({ status: "updated" }) as never);
  });
});

describe("missing settings row", () => {
  it("readSyncState creates it, so sync progress can be saved", async () => {
    const m = memoryDb({ app_settings: [] }, { unique: [{ table: "app_settings", cols: ["user_id"], name: "app_settings_pkey" }] });
    await readSyncState(m.db, "u9");
    expect(m.tables.app_settings.map((r) => r.user_id)).toEqual(["u9"]);
    await readSyncState(m.db, "u9");
    expect(m.tables.app_settings).toHaveLength(1);
  });
});
