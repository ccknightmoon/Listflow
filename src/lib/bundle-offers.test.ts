import { describe, it, expect, vi, afterEach } from "vitest";
import { planBundles, bundlePrice, minFor, type LiveForBundle, type RecentBuyer } from "./bundle-offers";
import { BUNDLE_DEFAULT } from "./v3-settings";
import { buyersFromOrders, runBundleOffers } from "./bundle-offers-server";
import { EBAY_MODERN_SCOPE_LIST } from "./ebay-oauth";

const NOW = Date.parse("2026-12-01T00:00:00Z");
const L = (id: string, over: Partial<LiveForBundle> = {}): LiveForBundle => ({ listingId: id, title: `Nike ${id}`, price: 30, brand: "Nike", itemType: "Hoodie", floor: 22, cost: 5, ...over });
const B = (u: string, over: Partial<RecentBuyer> = {}): RecentBuyer => ({ username: u, lastOrderAt: "2026-11-25T00:00:00Z", boughtItemIds: ["900"], boughtBrands: ["Nike"], boughtTypes: ["Hoodie"], ...over });
const S = { ...BUNDLE_DEFAULT, enabled: true };

describe("bundle price never goes below floor/cost", () => {
  it("10% off when floors allow it", () => {
    expect(bundlePrice([L("a"), L("b")], 10)).toEqual({ price: 54, percentOff: 10 });
  });
  it("clamped to the sum of floors/costs; under 5% saving = no offer", () => {
    expect(bundlePrice([L("a", { floor: 28 }), L("b", { floor: 28 })], 10)).toEqual({ price: 56, percentOff: 6 }); // clamped up to the floors
    expect(bundlePrice([L("a", { floor: 29 }), L("b", { floor: 29 })], 10)).toBeNull(); // only 3% left
  });
  it("uses the higher of floor and cost per item; no floor and no cost = not eligible", () => {
    expect(minFor(L("a", { floor: 10, cost: 15 }))).toBe(15);
    expect(minFor(L("a", { floor: null, cost: null }))).toBeNull();
    expect(bundlePrice([L("a", { floor: null, cost: null }), L("b")], 10)).toBeNull();
    const p = bundlePrice([L("a", { floor: 27 }), L("b", { floor: 27 })], 20)!;
    expect(p.price).toBe(54);
    expect(p.percentOff).toBe(10);
  });
});

describe("bundle plan", () => {
  it("matches what they bought, max 3 items, never the item they bought, once per 30 days", () => {
    const live = [L("900"), L("1"), L("2"), L("3"), L("4", { brand: "Adidas", itemType: "Pants" })];
    const p = planBundles(S, [B("anna"), B("ben")], live, new Map([["ben", NOW - 5 * 86_400_000]]), NOW);
    expect(p.offers).toHaveLength(1);
    expect(p.offers[0].items.map((i) => i.listingId)).toEqual(["1", "2", "3"]);
    expect(p.offers[0].bundlePrice).toBeGreaterThanOrEqual(3 * 22);
    expect(p.offers[0].message).toContain("Request total");
    expect(p.skipped).toEqual([{ buyer: "ben", reason: "already_messaged" }]);
  });
  it("old buyers (outside the window) and buyers with no match are skipped", () => {
    const p = planBundles(S, [B("old", { lastOrderAt: "2026-09-01T00:00:00Z" }), B("x", { boughtBrands: ["Gucci"], boughtTypes: ["Bag"] })], [L("1"), L("2")], new Map(), NOW);
    expect(p.offers).toEqual([]);
    expect(p.skipped).toEqual([{ buyer: "x", reason: "no_matching_items" }]);
  });
});

describe("orders -> buyers", () => {
  it("paid, not cancelled orders only", () => {
    const m = buyersFromOrders([
      { orderPaymentStatus: "PAID", creationDate: "2026-11-20T00:00:00Z", buyer: { username: "anna" }, lineItems: [{ legacyItemId: "1" }] },
      { orderPaymentStatus: "PAID", creationDate: "2026-11-28T00:00:00Z", buyer: { username: "anna" }, lineItems: [{ legacyItemId: "2" }] },
      { orderPaymentStatus: "PENDING", buyer: { username: "zed" }, lineItems: [] },
      { orderPaymentStatus: "PAID", cancelStatus: { cancelState: "CANCELED" }, buyer: { username: "can" }, lineItems: [] },
    ]);
    expect([...m.keys()]).toEqual(["anna"]);
    expect(m.get("anna")).toEqual({ lastOrderAt: "2026-11-28T00:00:00Z", itemIds: ["1", "2"] });
  });
});

describe("bundle runner is off by default", () => {
  afterEach(() => vi.unstubAllEnvs());
  const db = (settings: unknown) => ({ from: () => { const q: Record<string, unknown> = {}; const p = new Proxy(q, { get: (_t, k) => k === "maybeSingle" ? async () => ({ data: { bundle_offers: settings }, error: null }) : k === "then" ? (r: (v: unknown) => void) => r({ data: [], error: null }) : () => p }); return p; } });
  const conn = { userId: "u", ebayUserId: null, refreshToken: "x", grantedScopes: EBAY_MODERN_SCOPE_LIST.join(" "), policies: {} };
  it("send without setting + env sends nothing", async () => {
    const send = vi.fn();
    const ebay = { orders: vi.fn(async () => []), active: vi.fn(async () => []), send };
    expect((await runBundleOffers({ db: db({ enabled: true }) as never, connection: conn, now: NOW, ebay }, "u", { send: true })).sent).toBe(0);
    vi.stubEnv("BUNDLE_OFFERS_ENABLED", "1");
    expect((await runBundleOffers({ db: db(null) as never, connection: conn, now: NOW, ebay }, "u", { send: true })).sent).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
});
