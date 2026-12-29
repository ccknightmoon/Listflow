import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decidePrice, floorFromPercent, floorPercentOf, followFloor, toNinetyNine } from "./price-autopilot";
import { planBulkFloors, bulkFloorLive } from "./bulk-floor";
import { applyBulkFloors } from "./bulk-floor-server";
import { buildTradingItemXml } from "./trading-listing";
import { automationSwitches } from "./automation-status";
import { BulkFloorPreview } from "@/components/BulkFloorCard";

const comps = { suggestedPrice: 40, avgSold: 38, activeRangeLow: 20, activeRangeHigh: 60, sellOdds: "Medium" as const, comparableSoldCount: 0, comparableActiveCount: 14, listPrice: 40, floorPrice: 33 };
const own = (median: number, count = 3) => ({ count, low: median - 3, high: median + 4, median, avgDaysToSell: 12, matches: [] });

describe("price autopilot (speed plan P1-6)", () => {
  it(".99 prices; 80% floor rounded down to .99, never under cost, always under the price", () => {
    expect(toNinetyNine(28)).toBe(27.99);
    expect(toNinetyNine(27.4)).toBe(26.99);
    expect(toNinetyNine(0.4)).toBe(0.99);
    expect(floorFromPercent(27.99, 80)).toBe(21.99);
    expect(floorFromPercent(5.99, 80)).toBe(4.79);
    expect(floorFromPercent(27.99, 80, 25)).toBe(25);
    expect(floorFromPercent(27.99, 80, 30)).toBeNull(); // cost above price: no floor fits
    expect(floorFromPercent(0.99, 80)).toBeNull();
    expect(floorFromPercent(null, 80)).toBeNull();
  });
  it("own sold history first (2+ similar sales), else eBay comps, else the estimate", () => {
    const a = decidePrice(comps, own(36));
    expect(a).toMatchObject({ suggestedPrice: 35.99, priceSource: "own", ownCount: 3, comparableSoldCount: 3 });
    expect(a.priceSourceLabel).toBe("From your 3 sales ($33–$40)");
    expect(a.priceWarning).toBeUndefined();
    expect(decidePrice(comps, own(36, 1))).toMatchObject({ suggestedPrice: 40, priceSource: "comps", priceSourceLabel: "From 14 eBay listings" });
    expect(decidePrice(null, null)).toMatchObject({ priceSource: "estimate", noData: true });
    expect(decidePrice(null, own(20, 2))).toMatchObject({ suggestedPrice: 19.99, priceSource: "own" });
  });
  it("guardrail: own price > 25% under today's comps is flagged", () => {
    expect(decidePrice(comps, own(25)).priceWarning).toContain("more than 25% under");
  });
});

describe("special items: eBay's middle far over the usual price (Dec 26, 2026)", () => {
  const ebay = (avgSold: number, comparableActiveCount = 20, suggestedPrice = Math.round(avgSold * 0.6)) => ({ ...comps, avgSold, suggestedPrice, listPrice: suggestedPrice, comparableActiveCount });
  const h = (median: number, count = 9) => ({ similar: null, kind: { basis: "kind" as const, count, low: median - 5, high: median + 5, median, kindLabel: "T-shirts" }, brandMatters: false });
  const sim = (median: number) => ({ similar: { basis: "similar" as const, count: 6, low: median - 5, high: median + 5, median }, kind: null, brandMatters: true });
  it("starts from eBay's middle for Sel's real cases, flagged for a look", () => {
    const hendrix = decidePrice(ebay(150, 20, 39), null, h(29));
    expect(hendrix).toMatchObject({ suggestedPrice: 149.99, listPrice: 149.99, priceSource: "comps", priceSourceLabel: "Middle of 20 eBay listings" });
    expect(hendrix.priceWarning).toBe("eBay sellers ask about $150 for items like this, far over your usual $28.99. Check the price.");
    expect(decidePrice(ebay(75), own(25))).toMatchObject({ suggestedPrice: 74.99, priceSource: "comps" }); // Slayer
    expect(decidePrice(ebay(80), null, sim(32))).toMatchObject({ suggestedPrice: 79.99, priceSource: "comps" }); // Fred Babb
  });
  it("leaves the usual price alone under 2.5x, or with only a few eBay listings", () => {
    expect(decidePrice(ebay(50), own(24))).toMatchObject({ suggestedPrice: 23.99, priceSource: "own" }); // the Polo Sel kept
    expect(decidePrice(ebay(40), null, sim(25))).toMatchObject({ suggestedPrice: 24.99, priceSource: "house" });
    expect(decidePrice(ebay(150, 4), null, h(29))).toMatchObject({ suggestedPrice: 28.99, priceSource: "kind" });
    expect(decidePrice(null, null, h(29))).toMatchObject({ suggestedPrice: 28.99, priceSource: "kind" });
  });
});

describe("one-time bulk floor for live listings", () => {
  const rows = [
    { id: "00000000-0000-0000-0000-000000000001", ebay_listing_id: "111", title: "Nike tee", custom_sku: "1001", suggested_price: 27.99, best_offer_floor: null, cost_basis: null },
    { id: "00000000-0000-0000-0000-000000000002", ebay_listing_id: "222", suggested_price: 30, best_offer_floor: 20 }, // has one
    { id: "00000000-0000-0000-0000-000000000003", ebay_listing_id: null, suggested_price: 30 }, // draft
    { id: "00000000-0000-0000-0000-000000000004", ebay_listing_id: "444", suggested_price: 30, sold_at: "2026-12-01" }, // sold
    { id: "00000000-0000-0000-0000-000000000005", ebay_listing_id: "555", suggested_price: 0.99 }, // no floor fits
  ];
  it("plans only live listings without a floor", () => {
    const p = planBulkFloors(rows, 80);
    expect(p.items).toEqual([{ id: rows[0].id, listingId: "111", title: "Nike tee", sku: "1001", price: 27.99, floor: 21.99 }]);
    expect(p.skipped).toBe(1);
  });
  it("locked unless BULK_FLOOR_ENABLED=1 and confirmed; sends ONLY the Best Offer floor", async () => {
    const call = vi.fn(async () => ({ ok: true, errors: [], itemId: "111" }));
    const db = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows[0] }) }) }) }), update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }), insert: async () => ({ error: null }) }) };
    expect(bulkFloorLive({})).toBe(false);
    expect(await applyBulkFloors([rows[0].id], true, { db: db as never, userId: "u", pct: 80, call: call as never, env: {} })).toMatchObject({ ok: false, locked: true });
    expect(await applyBulkFloors([rows[0].id], false, { db: db as never, userId: "u", pct: 80, call: call as never, env: { BULK_FLOOR_ENABLED: "1" } })).toMatchObject({ ok: false });
    expect(call).not.toHaveBeenCalled();
    const r = await applyBulkFloors([rows[0].id, "junk"], true, { db: db as never, userId: "u", pct: 80, call: call as never, env: { BULK_FLOOR_ENABLED: "1" } });
    expect(r.done).toEqual([{ id: rows[0].id, floor: 21.99 }]);
    const item = (call.mock.calls[0] as unknown as [string, Parameters<typeof buildTradingItemXml>[0]])[1];
    const xml = buildTradingItemXml(item);
    expect(xml).toBe('<Item><ItemID>111</ItemID><BestOfferDetails><BestOfferEnabled>true</BestOfferEnabled></BestOfferDetails><ListingDetails><MinimumBestOfferPrice currencyID="USD">21.99</MinimumBestOfferPrice></ListingDetails></Item>');
  });
  // Dec 4 hardening: the row's price can be stale (eBay-app edits reach Listflow later).
  it("uses the LIVE eBay price for the floor, skips ended listings, and stops at the time budget", async () => {
    const call = vi.fn(async () => ({ ok: true, errors: [], itemId: "111" }));
    const db = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows[0] }) }) }) }), update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }), insert: async () => ({ error: null }) }) };
    const env = { BULK_FLOOR_ENABLED: "1" };
    // Row says $27.99, eBay says $19.99 (lowered in the eBay app): floor from $19.99, never above it.
    const r = await applyBulkFloors([rows[0].id], true, { db: db as never, userId: "u", pct: 80, call: call as never, env, livePrice: async () => ({ price: 19.99, active: true }) });
    expect(r.done).toEqual([{ id: rows[0].id, floor: floorFromPercent(19.99, 80, null) }]);
    expect(r.done[0].floor).toBeLessThan(19.99);
    // Ended on eBay: nothing sent.
    call.mockClear();
    const ended = await applyBulkFloors([rows[0].id], true, { db: db as never, userId: "u", pct: 80, call: call as never, env, livePrice: async () => ({ price: 27.99, active: false }) });
    expect(ended.failed[0].error).toMatch(/No longer live/);
    expect(call).not.toHaveBeenCalled();
    // Time budget: the rest come back to be sent again.
    let t = 0;
    const ids = [rows[0].id, rows[0].id.replace(/1$/, "7"), rows[0].id.replace(/1$/, "8")];
    const timed = await applyBulkFloors(ids, true, { db: db as never, userId: "u", pct: 80, call: call as never, env, budgetMs: 10, now: () => (t += 8) });
    expect(timed.done.length).toBe(1);
    expect(timed.rest).toEqual(ids.slice(1));
  });
  it("a rate-limit answer stops the run", async () => {
    const call = vi.fn(async () => ({ ok: false, errors: [{ code: "518", short: "Call usage limit has been reached." }] }));
    const db = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows[0] }) }) }) }) }) };
    const r = await applyBulkFloors([rows[0].id, rows[0].id.replace(/1$/, "6")], true, { db: db as never, userId: "u", pct: 80, call: call as never, env: { BULK_FLOOR_ENABLED: "1" } });
    expect(r).toMatchObject({ ok: false, rateLimited: true });
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("preview renders; switches listed and off by default", () => {
    const html = renderToStaticMarkup(createElement(BulkFloorPreview, { p: { pct: 80, live: false, count: 1, skipped: 0, items: planBulkFloors(rows, 80).items } }));
    expect(html).toContain("$27.99 → lowest offer $21.99");
    expect(html).toContain("Preview only");
    const sw = automationSwitches({});
    for (const k of ["BULK_FLOOR_ENABLED", "AUTO_LIST_ENABLED", "AI_FAST_VISION_MODEL", "AI_TAG_FINDER=0"]) expect(sw.find((s) => s.env === k)?.on).toBe(false);
  });
  it("Batch upload asks for own-history prices and follows the floor %", () => {
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page.match(/ownHistory: true/g)?.length).toBe(3);
    expect(page).toContain("floorFromPercent(price, floorPercentFor(speed, results[i]?.itemType), cost)");
  });
});

describe("floorForNewPrice (price drop never strands the floor)", () => {
  it("keeps a floor that's still under the price", async () => {
    const { floorForNewPrice } = await import("./price-autopilot");
    expect(floorForNewPrice(25, 30, 20)).toBe(20);
    expect(floorForNewPrice(25, 30, null)).toBeNull();
  });
  it("moves a floor at/above the new price down, same % as before", async () => {
    const { floorForNewPrice } = await import("./price-autopilot");
    expect(floorForNewPrice(20, 30, 24)).toBe(15.99); // 80%
    expect(floorForNewPrice(20, 30, 20)).toBe(12.99); // 66.7% of 20 = 13.33 -> 12.99
    expect(floorForNewPrice(4, 30, 24, 5)).toBeNull(); // cost above price: no Best Offer
  });
});

describe("the lowest offer follows the price (Dec 23)", () => {
  it("keeps its % when the price goes up or down", () => {
    expect(followFloor({ price: "50", floor: "23.99", pct: 80 })).toBe("39.99");
    expect(followFloor({ price: "20", floor: "23.99", pct: 80 })).toBe("15.99");
  });
  it("no offers stays no offers, a half-typed price changes nothing, and it never goes under the cost", () => {
    expect(followFloor({ price: "50", floor: "", pct: 80 })).toBe("");
    expect(followFloor({ price: "", floor: "23.99", pct: 80 })).toBe("23.99");
    expect(followFloor({ price: "20", floor: "23.99", pct: 80, cost: 18 })).toBe("18");
  });
  it("reads the % off a saved floor", () => {
    expect(floorPercentOf(40, 30)).toBe(75);
    expect(floorPercentOf(40, null)).toBeNull();
    expect(floorPercentOf(0, 30)).toBeNull();
  });
});
