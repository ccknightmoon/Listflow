import { afterEach, describe, expect, it, vi } from "vitest";
import { runAging } from "./aging-server";
import { fakeDb } from "@/test/fake-db";
import { EBAY_EXTENDED_SCOPES } from "./ebay-oauth";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const old = new Date(NOW - 40 * 86_400_000).toISOString();

function setup(settings: Record<string, unknown> | null, scopes: string | null = EBAY_EXTENDED_SCOPES) {
  const { db, inserts, updates } = fakeDb({
    app_settings: settings ? [{ user_id: "u", ...settings }] : { error: { code: "42703", message: "column price_drops_enabled does not exist" } },
    drafts: [{ id: "d1", user_id: "u", ebay_listing_id: "111111", best_offer_floor: null, cost_basis: 5, ebay_listed_at: old, custom_sku: "S1" }],
    price_drop_log: [],
  });
  const ebay = {
    active: async () => [{ listingId: "111111", title: "Tee", price: 40, startTime: old, thumbnail: "https://i.ebayimg.com/t.jpg" }, { listingId: "999999", title: "Not ours", price: 20, startTime: old }],
    revise: vi.fn(async () => ({ ok: true })),
    markdown: vi.fn(async () => ({ ok: true })),
    campaign: vi.fn(async () => ({ id: "C1" })),
    ads: vi.fn(async () => ({ added: 1 })),
  };
  return { deps: { db, logDb: db, connection: { userId: "u", ebayUserId: null, refreshToken: "r", grantedScopes: scopes, policies: {} }, now: NOW, ebay }, ebay, inserts, updates };
}
const noCalls = (e: ReturnType<typeof setup>["ebay"]) => { expect(e.revise).not.toHaveBeenCalled(); expect(e.markdown).not.toHaveBeenCalled(); expect(e.campaign).not.toHaveBeenCalled(); expect(e.ads).not.toHaveBeenCalled(); };

afterEach(() => vi.unstubAllEnvs());

describe("runAging", () => {
  it("no migration: nothing", async () => {
    const s = setup(null);
    expect((await runAging(s.deps, "u", { send: true })).available).toBe(false);
    noCalls(s.ebay);
  });
  it("preview shows the plan and changes nothing (even with everything on)", async () => {
    vi.stubEnv("PRICE_DROPS_ENABLED", "1"); vi.stubEnv("PROMOTED_LISTINGS_ENABLED", "1");
    const s = setup({ price_drops_enabled: true, promoted_enabled: true, automation_default_floor: false });
    const r = await runAging(s.deps, "u", { send: false });
    expect(r.plan?.drops.map((d) => [d.listingId, d.to])).toEqual([["111111", 36]]);
    expect(r.plan?.skipped.map((x) => x.reason)).toEqual(["no_floor_or_cost"]); // listed outside Listflow
    noCalls(s.ebay);
    expect(s.inserts).toEqual([]);
  });
  it("send: setting on but env off -> nothing", async () => {
    const s = setup({ price_drops_enabled: true, promoted_enabled: true });
    await runAging(s.deps, "u", { send: true });
    noCalls(s.ebay);
  });
  it("send: env on but setting off -> nothing (preview flag ignored)", async () => {
    vi.stubEnv("PRICE_DROPS_ENABLED", "1");
    const s = setup({ price_drops_enabled: false });
    await runAging(s.deps, "u", { send: true, previewEnabled: true });
    noCalls(s.ebay);
  });
  it("send price mode: revises to the safe price, updates the draft, logs", async () => {
    vi.stubEnv("PRICE_DROPS_ENABLED", "1");
    const s = setup({ price_drops_enabled: true, price_drop_mode: "price", automation_default_floor: false });
    const r = await runAging(s.deps, "u", { send: true });
    expect(s.ebay.revise).toHaveBeenCalledWith("111111", 36, "S1");
    expect(r.done).toBe(1);
    expect(s.inserts.find((i) => i.table === "price_drop_log")?.row).toMatchObject({ to_price: 36, base_price: 40, status: "done", mode: "price" });
    expect(s.updates.find((u) => u.table === "drafts")?.patch).toEqual({ suggested_price: 36 });
  });
  it("default floor (recommended 70% under $50) lets items with no floor or cost drop safely", async () => {
    const s = setup({ price_drops_enabled: true });
    const r = await runAging(s.deps, "u", { send: false });
    expect(r.plan?.drops.find((d) => d.listingId === "999999")).toMatchObject({ to: 18, defaultFloor: 14 });
    expect(r.plan?.skipped).toEqual([]);
  });
  it("sale mode needs its own env switch and the marketing permission", async () => {
    vi.stubEnv("PRICE_DROPS_ENABLED", "1");
    const s = setup({ price_drops_enabled: true, price_drop_mode: "sale" });
    await runAging(s.deps, "u", { send: true });
    noCalls(s.ebay);
    vi.stubEnv("MARKDOWN_SALES_ENABLED", "1");
    const t = setup({ price_drops_enabled: true, price_drop_mode: "sale" }, null);
    await runAging(t.deps, "u", { send: true });
    noCalls(t.ebay);
    const u = setup({ price_drops_enabled: true, price_drop_mode: "sale" });
    await runAging(u.deps, "u", { send: true });
    expect(u.ebay.markdown).toHaveBeenCalledTimes(1);
    expect(u.ebay.revise).not.toHaveBeenCalled();
    const body = (u.ebay.markdown.mock.calls[0] as unknown as [{ selectedInventoryDiscounts: Array<{ discountBenefit: { percentageOffItem: string } }> }])[0];
    expect(body.selectedInventoryDiscounts[0].discountBenefit.percentageOffItem).toBe("10");
  });
  it("promoted: only with env + setting + permission, only Listflow items", async () => {
    vi.stubEnv("PROMOTED_LISTINGS_ENABLED", "1");
    const s = setup({ promoted_enabled: true, promoted_ad_rate: 3 });
    const r = await runAging(s.deps, "u", { send: true });
    expect(s.ebay.ads).toHaveBeenCalledWith("C1", ["111111"], 3);
    expect(r.promoted).toBe(1);
    expect(s.ebay.revise).not.toHaveBeenCalled();
  });
});
