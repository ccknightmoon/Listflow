import { describe, expect, it } from "vitest";
import { AGING_DEFAULTS, bucketByAge, dropMinCents, parseSteps, planPriceDrops, stuckHint, agingSettingsFromRow, type AgingItem } from "./aging";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const on = { ...AGING_DEFAULTS, enabled: true };
const item = (o: Partial<AgingItem> = {}): AgingItem => ({ listingId: "1", title: "Tee", price: 40, listedAt: daysAgo(31), draftId: "d", floor: null, cost: 5, ...o });

describe("price-drop ladder", () => {
  it("off by default", () => {
    expect(AGING_DEFAULTS.enabled).toBe(false);
    expect(planPriceDrops(AGING_DEFAULTS, [item()], new Map(), NOW).drops).toEqual([]);
  });
  it("applies the step for the listing's age, once", () => {
    const p = planPriceDrops(on, [item()], new Map(), NOW);
    expect(p.drops[0]).toMatchObject({ stepDays: 30, percent: 10, from: 40, to: 36, basePrice: 40 });
    const again = planPriceDrops(on, [item({ price: 36 })], new Map([["1", [{ stepDays: 30, basePrice: 40 }]]]), NOW);
    expect(again.skipped[0].reason).toBe("step_done");
  });
  it("next step is off the ORIGINAL price (no compounding)", () => {
    const p = planPriceDrops(on, [item({ price: 36, listedAt: daysAgo(46) })], new Map([["1", [{ stepDays: 30, basePrice: 40 }]]]), NOW);
    expect(p.drops[0]).toMatchObject({ stepDays: 45, to: 34, basePrice: 40 });
  });
  it("never below cost; stays above the Best Offer floor; never raises", () => {
    expect(planPriceDrops(on, [item({ cost: 38 })], new Map(), NOW).drops[0]).toMatchObject({ to: 38, limitedBy: "cost" });
    expect(planPriceDrops(on, [item({ cost: null, floor: 37 })], new Map(), NOW).drops[0]).toMatchObject({ to: 37.01, limitedBy: "floor" });
    expect(planPriceDrops(on, [item({ cost: 40 })], new Map(), NOW).skipped[0].reason).toBe("at_floor");
    expect(planPriceDrops(on, [item({ floor: 39.99, cost: null })], new Map(), NOW).skipped[0].reason).toBe("at_floor");
  });
  it("skips too-new, unknown floor+cost (default floor off), no price", () => {
    const off = { ...on, defaultFloor: null };
    const p = planPriceDrops(off, [item({ listingId: "a", listedAt: daysAgo(5) }), item({ listingId: "b", cost: null, floor: null }), item({ listingId: "c", price: null })], new Map(), NOW);
    expect(p.skipped.map((s) => s.reason).sort()).toEqual(["no_floor_or_cost", "no_price", "too_new"]);
  });
  it("no floor and no cost: uses the default floor (70% under $50, 75% from $50)", () => {
    const p = planPriceDrops(on, [item({ cost: null, floor: null })], new Map(), NOW);
    expect(p.drops[0]).toMatchObject({ to: 36, defaultFloor: 28 });
    expect(planPriceDrops(on, [item({ price: 100, cost: null, floor: null })], new Map(), NOW).drops[0]).toMatchObject({ to: 90, defaultFloor: 75 });
  });
  it("oldest items first; one step per run; 2 weeks between drops", () => {
    const p = planPriceDrops(on, [item({ listingId: "new", listedAt: daysAgo(31) }), item({ listingId: "old", listedAt: daysAgo(200) })], new Map(), NOW);
    expect(p.drops.map((d) => d.listingId)).toEqual(["old", "new"]);
    // 200 days old with no history: only the first step (10%), not 30% at once.
    expect(p.drops[0]).toMatchObject({ stepDays: 30, to: 36 });
    const recent = planPriceDrops(on, [item({ price: 36, listedAt: daysAgo(200) })], new Map([["1", [{ stepDays: 30, basePrice: 40, at: daysAgo(3) }]]]), NOW);
    expect(recent.skipped[0].reason).toBe("too_soon");
  });
  it("floor min is one cent above the floor", () => {
    expect(dropMinCents(10, null)).toEqual({ min: 1001, by: "floor" });
    expect(dropMinCents(null, null)).toEqual({ min: 99, by: "minimum" });
  });
  it("validates ladders", () => {
    expect(parseSteps([{ days: 30, percent: 10 }, { days: 45, percent: 15 }])).toHaveLength(2);
    expect(parseSteps([{ days: 45, percent: 10 }, { days: 30, percent: 15 }])).toBeNull();
    expect(parseSteps([{ days: 30, percent: 60 }])).toBeNull();
    expect(parseSteps([])).toBeNull();
    expect(agingSettingsFromRow({ price_drops_enabled: true, price_drop_steps: "junk" }).steps).toEqual(AGING_DEFAULTS.steps);
  });
});

describe("aging board", () => {
  it("buckets by age with money tied up", () => {
    const b = bucketByAge([item({ listedAt: daysAgo(3) }), item({ listedAt: daysAgo(40), cost: null }), item({ listedAt: daysAgo(120), price: 10, cost: 2 })], NOW);
    expect(b.map((x) => x.count)).toEqual([1, 1, 0, 1]);
    expect(b[1].missingCost).toBe(1);
    expect(b[3]).toMatchObject({ listValue: 10, costTiedUp: 2 });
  });
  it("stuck hints", () => {
    expect(stuckHint(40, 2000, 30)).toBe("price");
    expect(stuckHint(2, 50, 30)).toBe("title");
    expect(stuckHint(40, 2000, 3)).toBeNull();
  });
});

describe("seasonal hold and watcher order (review items 29, 30)", () => {
  it("holds coats and jackets at full price October to December only", async () => {
    const { inSeasonHold } = await import("./aging");
    expect(inSeasonHold("Vintage M-65 Field Jacket Olive", Date.parse("2026-12-09T00:00:00Z"))).toBe(true);
    expect(inSeasonHold("Vintage M-65 Field Jacket Olive", Date.parse("2027-01-05T00:00:00Z"))).toBe(false);
    expect(inSeasonHold("Dave Matthews Band Tee", Date.parse("2026-12-09T00:00:00Z"))).toBe(false);
  });
  it("same age: watched items drop first", () => {
    const p = planPriceDrops(on, [item({ listingId: "cold", watchCount: 0 }), item({ listingId: "hot", watchCount: 4 })], new Map(), NOW);
    expect(p.drops.map((d) => d.listingId)).toEqual(["hot", "cold"]);
  });
  it("eBay sales: 30 days back at full price before the next sale (no fake 'was' price)", () => {
    const sale = { ...on, mode: "sale" as const };
    const afterSale = (d: number) => new Map([["1", [{ stepDays: 30, basePrice: 40, at: daysAgo(d), sale: true }]]]);
    const old = item({ listedAt: daysAgo(200) });
    expect(planPriceDrops(sale, [old], afterSale(20), NOW).skipped[0].reason).toBe("too_soon");
    expect(planPriceDrops(sale, [old], afterSale(43), NOW).skipped[0].reason).toBe("too_soon");
    expect(planPriceDrops(sale, [old], afterSale(45), NOW).drops[0]).toMatchObject({ stepDays: 45 });
    // A quiet cut before the first sale (mixed mode) keeps the 2-week gap.
    const mixed = { ...on, mode: "mixed" as const };
    const quiet = new Map([["1", [{ stepDays: 60, basePrice: 40, at: daysAgo(15) }]]]);
    expect(planPriceDrops(mixed, [item({ price: 32, listedAt: daysAgo(95) })], quiet, NOW).drops[0]).toMatchObject({ stepDays: 90 });
  });
});
