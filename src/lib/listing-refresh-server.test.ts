// Refresh listing, server side: the plan changes nothing, price/category come
// unticked, and the update sends only what was ticked, refuses eBay-side
// edits, never double-sends, and handles eBay's limits. eBay/OpenAI mocked.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";

const m = vi.hoisted(() => ({
  live: null as Record<string, unknown> | null,
  hash: "a".repeat(32),
  call: vi.fn(),
  built: { title: "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Medium Fruit of the Loom", descriptionHtml: "<div>new</div>", aspects: { Size: ["M"], Department: ["Men"] }, conditionDescription: "Good pre-owned condition.", package: { weightOz: 8, lengthIn: 10, widthIn: 8, heightIn: 1 }, pictureUrls: ["https://p/1.jpg"], bestOffer: { enabled: true, autoDecline: 20 }, price: 30, quantity: 1, sku: "1750" },
  ai: vi.fn(),
  coach: [] as unknown[],
}));

vi.mock("@/lib/ebay-item", () => ({
  getLiveItem: vi.fn(async () => m.live),
  isEndedStatus: (s: string) => s === "Completed" || s === "Ended",
  liveItemHash: () => m.hash,
}));
vi.mock("@/lib/trading-publish", async (orig) => {
  const real = await orig<typeof import("@/lib/trading-publish")>();
  return { ...real, buildItemForDraft: vi.fn(async (d: Record<string, unknown>) => ({ item: { ...m.built, title: d.title === "Old title" ? "Old title" : m.built.title }, conditionIds: [3000], missingRequired: [], rejected: [] })), tradingItemCall: m.call };
});
vi.mock("@/lib/description-settings-server", () => ({ loadDescriptionSettings: async () => ({ storeFooter: null, descPrefs: { storeIntro: "Welcome", measurementsSeePhotos: false } }) }));
vi.mock("@/lib/ebay-item-import", () => ({ markSynced: vi.fn(async () => {}) }));
vi.mock("@/lib/ebay-listings", () => ({ invalidateListingsAround: vi.fn() }));
vi.mock("@/lib/private-photos-server", () => ({ resolveImagesForOpenAI: async (x: unknown) => x, ebayPhotoUrls: async (u: string[]) => u.map((x) => `https://signed${x}`), externalPhotoUrls: async (u: string[]) => u.map((x) => `https://signed${x}`), EBAY_URL_TTL_S: 1 }));
vi.mock("@/lib/ai-usage", () => ({ checkAndConsumeAiUsage: async () => ({ allowed: true, remaining: 10, message: "" }) }));
vi.mock("@/lib/openai-request", () => ({ openAIPost: m.ai }));
vi.mock("@/lib/ebay-category", () => ({ chooseCategory: async () => ({ categoryId: "15687", categoryPath: "Clothing > Men > T-Shirts" }) }));
vi.mock("@/lib/listing-enrich", () => ({ refillForCategory: async (_k: unknown, i: { aspects: Record<string, string[]> }) => ({ itemSpecifics: { ...i.aspects, Department: ["Men"] } }) }));
vi.mock("@/lib/ebay-store-categories", () => ({ fetchStoreCategories: async () => [{ id: "11", name: "Outerwear & Coats", path: "Outerwear & Coats" }, { id: "22", name: "Tops, Tees & Sweaters", path: "Tops, Tees & Sweaters" }] }));
vi.mock("@/lib/own-sales-server", () => ({ loadOwnSales: async () => ({ sales: [] }) }));
vi.mock("@/lib/pricing-coach", () => ({ coachFlags: () => m.coach }));

import { applyRefresh, planRefresh, type RefreshCtx } from "@/lib/listing-refresh-server";

const draft = {
  id: "9619692e-970d-4cd4-b11c-3877cca7cd11", user_id: "u1", custom_sku: "1750", ebay_listing_id: "168898531420", sold_at: null, imported_from_ebay_at: null,
  title: "Old title", brand: "Fruit of the Loom", item_type: "T-Shirt", size: "M", color: "Multicolor", pattern: "Graphic Print", theme: "Music", condition: "Good used", flaws: null,
  suggested_price: 30, best_offer_floor: 20, quantity: 1, store_category_id: "11", store_category_name: "Outerwear & Coats", package_override: null,
  item_specifics: { categoryId: "155183", categoryPath: "Clothing > Men > Coats, Jackets & Vests", aspects: { Size: ["M"], Brand: ["Fruit of the Loom"], Pattern: ["Graphic Print"] }, measurements: [{ key: "pitToPit", inches: 20, approx: true }] },
  description: 'Measurements: Pit to pit: 20".\n\nThis is a vintage Dave Matthews Band shirt from a concert in 2002.',
  photo_urls: ["/api/photos/u1/a.jpg", "/api/photos/u1/b.jpg"],
};
const liveItem = () => ({ itemId: "168898531420", title: "Old title", descriptionHtml: "<p>old</p>", price: 30, quantity: 1, quantitySold: 0, sku: "1750", conditionId: 3000, conditionName: "Used", conditionDescription: "old cond", categoryId: "155183", categoryName: null, specifics: { Size: ["M"] }, pictures: [], storeCategoryId: "11", status: "Active", startTime: null, endTime: null, watchCount: 3, inventoryModel: false });
const ok = { ack: "Success", ok: true, itemId: "168898531420", errors: [], warnings: [], feesTotal: null, startTime: null };
let db: ReturnType<typeof fakeSupabase>;
const ctx = (): RefreshCtx => ({ supabase: db.client as never, userId: "u1", connection: { userId: "u1" } as never, apiKey: "sk-test" });

beforeEach(() => {
  m.live = liveItem();
  m.hash = "a".repeat(32);
  m.call.mockReset().mockResolvedValue(ok);
  m.ai.mockReset().mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ printedText: "DAVE MATTHEWS BAND / STAND UP / 2005", subject: "Dave Matthews Band Stand Up 2005", description: "Tie-dye Dave Matthews Band Stand Up 2005 T-shirt.", tieDye: true }) } }] });
  m.coach = [];
  db = fakeSupabase({ app_settings: { data: { shipping_presets: null } }, drafts: { data: null } });
});

describe("planRefresh", () => {
  it("proposes every improvement without sending anything; category + price unticked", async () => {
    m.coach = [{ suggested: 24.99, reason: "Your 3 similar sales went for ~$22." }];
    const plan = await planRefresh(ctx(), draft as never);
    if ("error" in plan) throw new Error(plan.error);
    expect(m.call).not.toHaveBeenCalled();
    const keys = Object.fromEntries(plan.changes.map((c) => [c.key, c.defaultOn]));
    expect(keys).toMatchObject({ title: true, description: true, specifics: true, condition: true, storeCategory: true, package: true, category: false, price: false });
    expect(plan.proposal.title).toBe("Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Medium Fruit of the Loom");
    expect(plan.proposal.description).not.toMatch(/2002|vintage/i);
    expect(plan.proposal.storeCategory).toEqual({ id: "22", name: "Tops, Tees & Sweaters" });
    expect(plan.proposal.category?.id).toBe("15687");
    expect(plan.proposal.price).toBe(24.99);
    expect(plan.changes.find((c) => c.key === "specifics")?.detail).toContain("+ Department: Men");
    expect(plan.baseHash).toBe("a".repeat(32));
    // one photo read (2 low-detail photos: measurements are already there)
    expect(m.ai).toHaveBeenCalledTimes(1);
    const content = (m.ai.mock.calls[0][1] as { messages: Array<{ content: Array<{ type: string; image_url?: { detail: string } }> }> }).messages[0].content;
    expect(content.filter((c) => c.type === "image_url").map((c) => c.image_url!.detail)).toEqual(["low", "low"]);
  });

  it("refuses sold, ended and old-API listings", async () => {
    expect(await planRefresh(ctx(), { ...draft, sold_at: "2026-12-01" } as never)).toMatchObject({ error: expect.stringMatching(/sold/) });
    m.live = { ...liveItem(), status: "Completed" };
    expect(await planRefresh(ctx(), draft as never)).toMatchObject({ ended: true });
    m.live = { ...liveItem(), inventoryModel: true };
    expect(await planRefresh(ctx(), draft as never)).toMatchObject({ error: expect.stringMatching(/older listing tool/) });
  });

  it("still plans when the AI read fails (title kept, wrong year dropped anyway)", async () => {
    m.ai.mockRejectedValueOnce(new Error("timeout"));
    const plan = await planRefresh(ctx(), draft as never);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.notes.join(" ")).toMatch(/didn't answer/);
  });
});

describe("applyRefresh", () => {
  const send = () => m.call.mock.calls.map((c) => c[1] as Record<string, unknown>);

  it("sends only the ticked fields (title) — no price, quantity, photos or policies — and saves the draft for this user only", async () => {
    const r = await applyRefresh(ctx(), draft as never, { changes: { title: "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Medium Fruit of the Loom" }, baseHash: "a".repeat(32) });
    expect(r).toMatchObject({ ok: true, applied: ["title"] });
    expect(send()).toHaveLength(1);
    const item = send()[0];
    expect(item.itemId).toBe("168898531420");
    expect(item.title).toMatch(/^Dave Matthews Band/);
    for (const k of ["price", "quantity", "policies", "pictureUrls", "aspects", "bestOffer", "categoryId"]) expect(item[k]).toBeUndefined();
    const upd = db.calls.find((c) => c.table === "drafts" && c.ops.some(([op]) => op === "update"));
    expect(upd?.ops).toEqual(expect.arrayContaining([["update", [{ title: expect.stringMatching(/^Dave/) }]], ["eq", ["user_id", "u1"]]]));
  });

  it("refuses when eBay changed since the preview; sends after the seller confirms", async () => {
    const r = await applyRefresh(ctx(), draft as never, { changes: { title: "New" }, baseHash: "b".repeat(32) });
    expect(r).toMatchObject({ ok: false, conflict: true });
    expect(m.call).not.toHaveBeenCalled();
    expect(await applyRefresh(ctx(), draft as never, { changes: { title: "New" }, baseHash: "b".repeat(32), force: true })).toMatchObject({ ok: true });
  });

  it("a retry that changes nothing doesn't call eBay", async () => {
    m.live = { ...liveItem(), title: m.built.title };
    const r = await applyRefresh(ctx(), draft as never, { changes: { title: "New" } });
    expect(r).toMatchObject({ ok: true, unchanged: true });
    expect(m.call).not.toHaveBeenCalled();
  });

  it("one update per item at a time", async () => {
    let release!: () => void;
    m.call.mockImplementationOnce(() => new Promise((res) => { release = () => res(ok); }));
    const first = applyRefresh(ctx(), draft as never, { changes: { title: "New" } });
    await new Promise((r) => setTimeout(r, 5));
    expect(await applyRefresh(ctx(), draft as never, { changes: { title: "New" } })).toMatchObject({ ok: false, busy: true });
    release();
    expect(await first).toMatchObject({ ok: true });
  });

  it("eBay's call limit → 429 to wait and retry", async () => {
    m.call.mockResolvedValueOnce({ ...ok, ok: false, ack: "Failure", errors: [{ code: "518", short: "Call usage limit has been reached.", long: "", severity: "Error", params: [] }] });
    expect(await applyRefresh(ctx(), draft as never, { changes: { title: "New" } })).toMatchObject({ ok: false, status: 429, rateLimited: true });
  });

  it("a refused category change is dropped and the rest still goes", async () => {
    m.call
      .mockResolvedValueOnce({ ...ok, ok: false, ack: "Failure", errors: [{ code: "21916250", short: "Category is not valid", long: "You can't change the category of a listing with sales.", severity: "Error", params: [] }] })
      .mockResolvedValueOnce(ok);
    const r = await applyRefresh(ctx(), draft as never, { changes: { title: "New", category: { id: "15687", path: "T-Shirts" } } });
    expect(send()[0].categoryId).toBe("15687");
    expect(send()[1].categoryId).toBeUndefined();
    expect(r).toMatchObject({ ok: true, skipped: [expect.stringMatching(/category/)] });
    expect(r.ok && r.applied).not.toContain("category");
  });

  it("price only when ticked, sent with the offer floor; photos sent as readable links", async () => {
    await applyRefresh(ctx(), draft as never, { changes: { price: 24.99, photos: { urls: ["/api/photos/u1/b.jpg", "/api/photos/u1/a.jpg"] } } });
    expect(send()[0]).toMatchObject({ price: 24.99, bestOffer: m.built.bestOffer, pictureUrls: m.built.pictureUrls });
    expect(send()[0].quantity).toBeUndefined();
  });

  it("refuses bad input before talking to eBay", async () => {
    expect(await applyRefresh(ctx(), draft as never, { changes: { title: "x".repeat(81) } })).toMatchObject({ ok: false, status: 400 });
    expect(await applyRefresh(ctx(), draft as never, { changes: { price: 19 } })).toMatchObject({ ok: false, error: expect.stringMatching(/lowest offer/) });
    expect(await applyRefresh(ctx(), draft as never, { changes: { photos: { urls: ["/api/photos/other/x.jpg"] } } })).toMatchObject({ ok: false });
    expect(m.call).not.toHaveBeenCalled();
  });
});
