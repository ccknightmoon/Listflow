import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyEdits, checkTypedPrice, choicePercent, dropTarget, dropTotals, fromNowOnOffer, ladderExample, ladderPreset, LADDER_PRESETS, offerAt, offerTotals, parseApproveEdits, readDropAction } from "./approval-edits";
import { planUndoItems, undoCandidates, undoDaysLeft, undoSummary, type UndoItemRow } from "./approvals-undo";
import { planPriceDrops, parseSteps } from "./aging";
import { runAging } from "./aging-server";
import { undoProposal } from "./approvals-undo-server";
import { fakeDb } from "@/test/fake-db";
import { memoryDb } from "@/test/memory-db";
import { EBAY_EXTENDED_SCOPES } from "./ebay-oauth";

const NOW = Date.parse("2026-12-11T12:00:00Z");
// $40 item, first step (10% of base $40 = $36), floor $30 -> lowest $30.01.
const drop = { from: 40, to: 36, percent: 10, basePrice: 40, lowest: 30.01 };

describe("price drop amounts on the card", () => {
  it("Lighter = half the step, Deeper = +5", () => {
    expect(choicePercent(10, "lighter")).toBe(5);
    expect(choicePercent(15, "lighter")).toBe(8);
    expect(choicePercent(10, "deeper")).toBe(15);
    expect(choicePercent(58, "deeper")).toBe(60);
  });
  it("targets follow the original price and stop at the lowest allowed", () => {
    const d = readDropAction(drop)!;
    expect(dropTarget(d, "planned")).toBe(36);
    expect(dropTarget(d, "lighter")).toBe(38);
    expect(dropTarget(d, "deeper")).toBe(34);
    expect(dropTarget({ ...d, lowest: 35 }, "deeper")).toBe(35);
  });
  it("Lighter that wouldn't lower the price = left as it is", () => {
    // Already at $36 after step 1; step 2 is 15% -> Lighter 8% of $40 = $36.80 > $36.
    const d = readDropAction({ from: 36, to: 34, percent: 15, basePrice: 40, lowest: 30.01 })!;
    expect(dropTarget(d, "lighter")).toBeNull();
    expect(applyEdits("price_drops", "i1", { from: 36, to: 34, percent: 15, basePrice: 40, lowest: 30.01 }, { choice: "lighter" })).toHaveProperty("skip");
  });
  it("typed prices: below today's, not under the floor/cap minimum", () => {
    const d = readDropAction(drop)!;
    expect(checkTypedPrice(d, "33.5")).toEqual({ price: 33.5 });
    expect(checkTypedPrice(d, 40)).toHaveProperty("error");
    expect(checkTypedPrice(d, 30)).toEqual({ error: "Lowest allowed: $30.01." });
    expect(checkTypedPrice(d, "abc")).toHaveProperty("error");
    // Older requests without limits: planned price only.
    expect(checkTypedPrice(readDropAction({ from: 40, to: 36, percent: 10 })!, 35)).toHaveProperty("error");
  });
  it("a typed price wins over the card choice; planned changes nothing", () => {
    expect(applyEdits("price_drops", "i1", drop, { choice: "deeper", prices: { i1: 33 } })).toEqual({ action: { ...drop, sendTo: 33, edited: "price" } });
    expect(applyEdits("price_drops", "i1", drop, { choice: "planned" })).toEqual({ action: drop });
    expect(applyEdits("price_drops", "i1", drop, { prices: { i1: 20 } })).toHaveProperty("error");
  });
  it("live totals", () => {
    const items = [{ id: "a", action: drop }, { id: "b", action: { ...drop, from: 20, to: 18, basePrice: 20, lowest: 14 } }];
    expect(dropTotals(items, {})).toMatchObject({ count: 2, giveUp: 6, to: 54 });
    expect(dropTotals(items, { choice: "deeper" })).toMatchObject({ count: 2, giveUp: 9, to: 51 });
    expect(dropTotals(items, { prices: { a: 39 } })).toMatchObject({ giveUp: 3 });
  });
  it("parses what the card sends and refuses bad input", () => {
    expect(parseApproveEdits({ choice: "deeper", prices: { "11111111-1111-1111-1111-111111111111": "12.345" }, offerPercent: 15 })).toEqual({ choice: "deeper", prices: { "11111111-1111-1111-1111-111111111111": 12.35 }, offerPercent: 15 });
    expect(parseApproveEdits({ choice: "huge" })).toHaveProperty("error");
    expect(parseApproveEdits({ offerPercent: 4 })).toHaveProperty("error");
    expect(parseApproveEdits({ offerPercent: 12.5 })).toHaveProperty("error");
    expect(parseApproveEdits({ prices: { nope: 1 } })).toHaveProperty("error");
    expect(parseApproveEdits(undefined)).toEqual({});
  });
});

describe("offer size on the card", () => {
  const offer = { price: 40, offerPrice: 36, discountPercent: 10, minAllowed: 33 };
  it("whole %, stops at the floor, refuses when even 5% is too deep", () => {
    expect(offerAt(offer, 15)).toEqual({ discountPercent: 15, offerPrice: 34 });
    expect(offerAt(offer, 20)).toEqual({ discountPercent: 17, offerPrice: 33.2 });
    expect(offerAt({ ...offer, minAllowed: 39 }, 10)).toBeNull();
    expect(applyEdits("watcher_offers", "i", offer, { offerPercent: 15 })).toEqual({ action: { ...offer, sendPercent: 15, sendOfferPrice: 34, edited: "percent" } });
    expect(applyEdits("watcher_offers", "i", offer, { offerPercent: 10 })).toEqual({ action: offer });
    expect(applyEdits("watcher_offers", "i", { ...offer, minAllowed: 39 }, { offerPercent: 15 })).toHaveProperty("skip");
  });
  it("totals", () => {
    expect(offerTotals([{ id: "a", action: offer }], 15)).toEqual({ count: 1, sales: 34, giveUp: 6, atFloor: 0 });
    expect(offerTotals([{ id: "a", action: offer }], null)).toEqual({ count: 1, sales: 36, giveUp: 4, atFloor: 0 });
  });
});

describe("Settings schedule", () => {
  it("presets are valid ladders and are recognised", () => {
    for (const p of Object.values(LADDER_PRESETS)) expect(parseSteps(p.steps)).toEqual(p.steps);
    expect(ladderPreset(LADDER_PRESETS.recommended.steps)).toBe("recommended");
    expect(ladderPreset([{ days: 30, percent: 10 }, { days: 90, percent: 25 }])).toBe("custom");
    expect(ladderExample(LADDER_PRESETS.recommended.steps)).toBe("A $30 item: $27.00 at 30 days, $25.50 at 45, $24.00 at 60.");
  });
  it("'from now on' only after a different amount, never by itself", () => {
    expect(fromNowOnOffer("watcher_offers", { offerPercent: 15 }, { offerPercent: 10 })?.patch).toEqual({ autoOffers: { percent: 15 } });
    expect(fromNowOnOffer("watcher_offers", { offerPercent: 10 }, { offerPercent: 10 })).toBeNull();
    expect(fromNowOnOffer("price_drops", { choice: "deeper" }, { ladder: LADDER_PRESETS.recommended.steps })?.patch).toEqual({ aging: { steps: LADDER_PRESETS.faster.steps } });
    expect(fromNowOnOffer("price_drops", { choice: "lighter" }, { ladder: LADDER_PRESETS.recommended.steps })?.patch).toEqual({ aging: { steps: LADDER_PRESETS.gentle.steps } });
    expect(fromNowOnOffer("price_drops", { prices: { a: 1 } }, { ladder: null })).toBeNull();
  });
  it("planner records the lowest allowed price (floor and $ cap)", () => {
    const old = new Date(NOW - 40 * 86_400_000).toISOString();
    const r = planPriceDrops({ enabled: true, mode: "price", steps: LADDER_PRESETS.recommended.steps, maxStepDollars: 50 }, [
      { listingId: "1", title: "Tee", price: 40, listedAt: old, draftId: null, floor: 30, cost: null },
      { listingId: "2", title: "Shirt", price: 140, listedAt: old, draftId: null, floor: 50, cost: null },
    ], new Map(), NOW);
    expect(r.drops.find((d) => d.listingId === "1")?.lowest).toBe(30.01);
    expect(r.drops.find((d) => d.listingId === "2")?.lowest).toBe(90);
  });
});

describe("sending an edited drop (server re-check)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const old = new Date(NOW - 40 * 86_400_000).toISOString();
  function setup() {
    const { db } = fakeDb({
      app_settings: [{ user_id: "u", price_drops_enabled: true, price_drop_mode: "price", automation_default_floor: false }],
      drafts: [{ id: "d1", user_id: "u", ebay_listing_id: "111111", best_offer_floor: 30, cost_basis: null, ebay_listed_at: old, custom_sku: "S1" }],
      price_drop_log: [],
    });
    const ebay = { active: async () => [{ listingId: "111111", title: "Tee", price: 40, startTime: old }], revise: vi.fn(async () => ({ ok: true })), markdown: vi.fn(), campaign: vi.fn(), ads: vi.fn() };
    return { deps: { db, logDb: db, connection: { userId: "u", ebayUserId: null, refreshToken: "r", grantedScopes: EBAY_EXTENDED_SCOPES, policies: {} }, now: NOW, ebay }, ebay };
  }
  it("sends the seller's price when it's inside today's limits", async () => {
    vi.stubEnv("PRICE_DROPS_ENABLED", "1");
    const s = setup();
    const r = await runAging(s.deps as never, "u", { send: true, only: new Map([["111111", { from: 40, to: 36, send: 33 }]]) });
    expect(s.ebay.revise).toHaveBeenCalledWith("111111", 33, "S1");
    expect(r.doneIds).toEqual(["111111"]);
  });
  it("a price under the floor (changed since) is never sent", async () => {
    vi.stubEnv("PRICE_DROPS_ENABLED", "1");
    const s = setup();
    const r = await runAging(s.deps as never, "u", { send: true, only: new Map([["111111", { from: 40, to: 36, send: 29 }]]) });
    expect(s.ebay.revise).not.toHaveBeenCalled();
    expect(r.staleIds).toEqual(["111111"]);
  });
});

describe("Undo", () => {
  const row = (id: string, listing: string, extra: Partial<UndoItemRow> = {}, action: Record<string, unknown> = {}): UndoItemRow => ({
    id, ebay_listing_id: listing, draft_id: `d-${id}`, title: `Item ${id}`, exec_status: "done", executed_at: new Date(NOW - 3_600_000).toISOString(), action: { from: 40, to: 36, ...action }, ...extra,
  });
  it("only done, not undone, inside 7 days, not eBay sales", () => {
    const items = [row("a", "1"), row("b", "2", { exec_status: "stale" }), row("c", "3", {}, { undoneAt: "x" }), row("d", "4", { executed_at: new Date(NOW - 8 * 86_400_000).toISOString() }), row("e", "5", {}, { sale: true })];
    expect(undoCandidates(items, NOW).map((i) => i.id)).toEqual(["a"]);
    expect(undoDaysLeft(new Date(NOW - 3_600_000).toISOString(), NOW)).toBe(7);
    expect(undoDaysLeft(new Date(NOW - 6.5 * 86_400_000).toISOString(), NOW)).toBe(1);
  });
  it("puts back only items still at the price Listflow set (edited price counts)", () => {
    const items = [row("a", "1"), row("b", "2"), row("c", "3", {}, { sendTo: 33 })];
    const live = new Map([["1", 36], ["2", 35], ["3", 33]]);
    const r = planUndoItems(items, live);
    expect(r.restore.map((x) => [x.id, x.from, x.to])).toEqual([["a", 40, 36], ["c", 40, 33]]);
    expect(r.skipped).toEqual([{ id: "b", reason: "repriced" }]);
    expect(planUndoItems([row("z", "9")], new Map()).skipped).toEqual([{ id: "z", reason: "sold_or_ended" }]);
    expect(undoSummary(3, 2, r.skipped, 0)).toBe("Put back 2 of 3. 1 left alone: 1 re-priced since.");
  });
  it("end to end: eBay gets the old price, the item is marked, a second undo does nothing", async () => {
    const P = "11111111-1111-1111-1111-111111111111";
    const { db, tables } = memoryDb({
      automation_proposals: [{ id: P, user_id: "u", kind: "price_drops", status: "done" }],
      automation_proposal_items: [
        { id: "i1", proposal_id: P, user_id: "u", ebay_listing_id: "111111", draft_id: "d1", title: "Tee", exec_status: "done", executed_at: new Date(NOW - 3_600_000).toISOString(), action: { from: 40, to: 36 } },
        { id: "i2", proposal_id: P, user_id: "u", ebay_listing_id: "222222", draft_id: null, title: "Sold one", exec_status: "done", executed_at: new Date(NOW - 3_600_000).toISOString(), action: { from: 20, to: 18 } },
      ],
      drafts: [{ id: "d1", user_id: "u", custom_sku: "S1", suggested_price: 36 }],
    });
    const dbx = Object.assign(Object.create(Object.getPrototypeOf(db)), db, { rpc: async () => ({ data: true, error: null }) });
    const revise = vi.fn(async () => ({ ok: true }));
    const afterRaise = vi.fn(async () => true);
    const conn = { userId: "u", ebayUserId: null, refreshToken: "r", grantedScopes: null, policies: {} } as never;
    const r = await undoProposal(dbx, "u", P, "all", conn, { active: async () => [{ listingId: "111111", price: 36 }], revise, afterRaise }, NOW);
    expect(r.message).toBe("Put back 1 of 2. 1 left alone: 1 sold or ended.");
    expect(revise).toHaveBeenCalledWith("111111", 40, "S1");
    expect(afterRaise).toHaveBeenCalledWith("111111", 36, 40);
    expect((tables.automation_proposal_items.find((i) => i.id === "i1")!.action as Record<string, unknown>).undoneAt).toBeTruthy();
    expect(tables.drafts[0].suggested_price).toBe(40);
    const again = await undoProposal(dbx, "u", P, "all", conn, { active: async () => [], revise, afterRaise }, NOW + 200_000);
    expect(again.error).toMatch(/Nothing left/);
    expect(revise).toHaveBeenCalledTimes(1);
  });
  it("a double tap is refused while one is running", async () => {
    const P = "11111111-1111-1111-1111-111111111112";
    const { db } = memoryDb({ automation_proposals: [{ id: P, user_id: "u", kind: "price_drops", status: "done" }], automation_proposal_items: [] });
    const dbx = Object.assign(Object.create(Object.getPrototypeOf(db)), db, { rpc: async () => ({ data: false, error: null }) });
    const r = await undoProposal(dbx, "u", P, "all", {} as never, { active: async () => [], revise: vi.fn() }, NOW);
    expect(r.error).toMatch(/Already/);
  });
  it("Promoted: takes the items out of the campaign", async () => {
    const P = "11111111-1111-1111-1111-111111111113";
    const exec = new Date(NOW - 3_600_000).toISOString();
    const { db, tables } = memoryDb({
      automation_proposals: [{ id: P, user_id: "u", kind: "promoted", status: "done" }],
      automation_proposal_items: [{ id: "p1", proposal_id: P, user_id: "u", ebay_listing_id: "111111", draft_id: "d1", title: "Tee", exec_status: "done", executed_at: exec, action: { adRate: 3 } }],
      app_settings: [{ user_id: "u", promoted_campaign_id: "C1" }],
    });
    const dbx = Object.assign(Object.create(Object.getPrototypeOf(db)), db, { rpc: async () => ({ data: true, error: null }) });
    const removeAds = vi.fn(async () => ({ removed: ["111111"], failed: [] }));
    const r = await undoProposal(dbx, "u", P, "all", {} as never, { active: async () => [], revise: vi.fn(), removeAds }, NOW);
    expect(removeAds).toHaveBeenCalledWith("C1", ["111111"]);
    expect(r.message).toBe("Stopped promoting 1 of 1.");
    expect((tables.automation_proposal_items[0].action as Record<string, unknown>).undoneAt).toBeTruthy();
  });
  it("auctions: only with no bids; ends the auction and brings the fixed-price listing back", async () => {
    const P = "11111111-1111-1111-1111-111111111114";
    const exec = new Date(NOW - 3_600_000).toISOString();
    const { db, tables } = memoryDb({
      automation_proposals: [{ id: P, user_id: "u", kind: "last_chance", status: "done" }],
      automation_proposal_items: [
        { id: "a1", proposal_id: P, user_id: "u", ebay_listing_id: "100", draft_id: "d1", title: "No bids", exec_status: "done", executed_at: exec, action: { price: 30, auctionItemId: "200", oldListingId: "100" } },
        { id: "a2", proposal_id: P, user_id: "u", ebay_listing_id: "101", draft_id: "d2", title: "Has a bid", exec_status: "done", executed_at: exec, action: { price: 20, auctionItemId: "201", oldListingId: "101" } },
      ],
      drafts: [{ id: "d1", user_id: "u", ebay_listing_id: "200" }, { id: "d2", user_id: "u", ebay_listing_id: "201" }],
    });
    const dbx = Object.assign(Object.create(Object.getPrototypeOf(db)), db, { rpc: async () => ({ data: true, error: null }) });
    const getItem = vi.fn(async (id: string) => ({ status: "Active", quantitySold: 0, bidCount: id === "201" ? 1 : 0 }));
    const endItem = vi.fn(async () => ({ success: true }));
    const relist = vi.fn(async () => ({ success: true, newItemId: "300" }));
    const r = await undoProposal(dbx, "u", P, "all", {} as never, { active: async () => [], revise: vi.fn(), getItem, endItem, relist }, NOW);
    expect(endItem).toHaveBeenCalledTimes(1);
    expect(endItem).toHaveBeenCalledWith("200");
    expect(relist).toHaveBeenCalledWith("100");
    expect(r.message).toBe("Back to fixed price: 1 of 2. 1 left alone: 1 already have a bid.");
    expect(tables.drafts.find((d) => d.id === "d1")?.suggested_price).toBe(30);
    expect((tables.automation_proposal_items.find((i) => i.id === "a2")!.action as Record<string, unknown>).undoneAt).toBeUndefined();
  });
  it("listed drafts: ends the listing and puts the item back in Drafts; sold ones are left", async () => {
    const P = "11111111-1111-1111-1111-111111111115";
    const exec = new Date(NOW - 3_600_000).toISOString();
    const { db, tables } = memoryDb({
      automation_proposals: [{ id: P, user_id: "u", kind: "list_drafts", status: "done" }],
      automation_proposal_items: [
        { id: "l1", proposal_id: P, user_id: "u", ebay_listing_id: null, draft_id: "d1", title: "Live", exec_status: "done", executed_at: exec, action: {} },
        { id: "l2", proposal_id: P, user_id: "u", ebay_listing_id: null, draft_id: "d2", title: "Sold", exec_status: "done", executed_at: exec, action: {} },
        { id: "l3", proposal_id: P, user_id: "u", ebay_listing_id: null, draft_id: "d3", title: "Not up yet", exec_status: "done", executed_at: exec, action: {} },
      ],
      drafts: [{ id: "d1", user_id: "u", ebay_listing_id: "500" }, { id: "d2", user_id: "u", ebay_listing_id: "501" }, { id: "d3", user_id: "u", ebay_listing_id: null }],
    });
    const dbx = Object.assign(Object.create(Object.getPrototypeOf(db)), db, { rpc: async () => ({ data: true, error: null }) });
    const getItem = vi.fn(async (id: string) => ({ status: "Active", quantitySold: id === "501" ? 1 : 0 }));
    const endItem = vi.fn(async () => ({ success: true }));
    const r = await undoProposal(dbx, "u", P, "all", {} as never, { active: async () => [], revise: vi.fn(), getItem, endItem }, NOW);
    expect(endItem).toHaveBeenCalledWith("500");
    expect(endItem).toHaveBeenCalledTimes(1);
    expect(tables.drafts.find((d) => d.id === "d1")?.ebay_listing_id).toBeNull();
    expect(tables.drafts.find((d) => d.id === "d2")?.ebay_listing_id).toBe("501");
    expect(r.message).toMatch(/^Took down 1 of 3\. 2 left alone/);
  });
  it("offers and other one-way changes say so instead of offering Undo", () => {
    const route = readFileSync("src/app/api/automation/proposals/route.ts", "utf8");
    expect(route).toContain("undoNote");
    const page = readFileSync("src/app/approvals/page.tsx", "utf8");
    expect(page).toContain("This can't be undone.");
  });
});
