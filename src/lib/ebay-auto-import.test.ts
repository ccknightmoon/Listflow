import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Every eBay call goes through tradingRequest: record the call names.
const { ebay } = vi.hoisted(() => ({ ebay: { calls: [] as string[], items: new Map<string, string>(), active: [] as string[] } }));
vi.mock("@/lib/ebay-inventory", () => ({
  tradingRequest: async (call: string, xml: string) => {
    ebay.calls.push(call);
    if (call === "GetMyeBaySelling") {
      const page = Number(xml.match(/<PageNumber>(\d+)</)?.[1] ?? 1);
      const ids = ebay.active.slice((page - 1) * 200, page * 200);
      return { status: 200, body: `<Ack>Success</Ack><ActiveList><ItemArray>${ids.map((id) => `<Item><ItemID>${id}</ItemID><Title>T ${id}</Title><ListingDetails><StartTime>2026-09-01T00:00:00.000Z</StartTime></ListingDetails></Item>`).join("")}</ItemArray><PaginationResult><TotalNumberOfPages>${Math.max(1, Math.ceil(ebay.active.length / 200))}</TotalNumberOfPages><TotalNumberOfEntries>${ebay.active.length}</TotalNumberOfEntries></PaginationResult></ActiveList>` };
    }
    if (call === "GetItem") {
      const id = xml.match(/<ItemID>(\d+)</)?.[1] ?? "";
      return { status: 200, body: ebay.items.get(id) ?? `<Ack>Failure</Ack><LongMessage>Item not found</LongMessage>` };
    }
    return { status: 200, body: "<Ack>Failure</Ack>" };
  },
}));

import { memoryDb, type Row } from "@/test/memory-db";
import { ebayContext } from "@/lib/ebay-request-context";
import { invalidateListings } from "@/lib/ebay-listings";
import { importOne, importRow, runImportStep, pickMissing, parseImportState, readImportSettings, importStatusView, updateIgnoredListings, MAX_ATTEMPTS, GRACE_MS, type Candidate } from "@/lib/ebay-auto-import";
import type { LiveItem } from "@/lib/ebay-item";

const U = "user-1";
const NOW = Date.parse("2026-11-26T12:00:00Z");
const unique = [
  { table: "drafts", cols: ["user_id", "ebay_listing_id"], name: "drafts_user_listing_unique" },
  { table: "drafts", cols: ["custom_sku"], name: "drafts_custom_sku_unique" },
];
const id = (n: number) => String(256000000000 + n);
const live = (n: number, over: Partial<LiveItem> = {}): LiveItem => ({
  itemId: id(n), title: `Vintage Tee ${n}`, descriptionHtml: "<p>From the eBay app</p>", price: 20 + n, quantity: 3, quantitySold: 1,
  sku: String(1000 + n), conditionId: 3000, conditionName: "Pre-owned - Good", conditionDescription: null, categoryId: "15687", categoryName: "Men:Shirts:T-Shirts",
  specifics: { Brand: ["Nike"], Size: ["L"] }, pictures: [`https://i.ebayimg.com/images/g/${n}/s-l1600.jpg`, `https://i.ebayimg.com/images/g/${n}b/s-l1600.jpg`],
  storeCategoryId: null, status: "Active", startTime: "2026-08-01T10:00:00.000Z", endTime: null, watchCount: 2, inventoryModel: false,
  bestOfferEnabled: true, minimumBestOfferPrice: 15, ...over,
});
const getItemXml = (l: LiveItem) =>
  `<Ack>Success</Ack><Item><ItemID>${l.itemId}</ItemID><Title>${l.title}</Title><Description>${l.descriptionHtml}</Description><Quantity>${l.quantity}</Quantity><SKU>${l.sku}</SKU><ConditionID>3000</ConditionID><PrimaryCategory><CategoryID>15687</CategoryID><CategoryName>Men:Shirts:T-Shirts</CategoryName></PrimaryCategory><ItemSpecifics><NameValueList><Name>Brand</Name><Value>Nike</Value></NameValueList></ItemSpecifics><PictureDetails>${l.pictures.map((p) => `<PictureURL>${p}</PictureURL>`).join("")}</PictureDetails><SellingStatus><CurrentPrice>${l.price}</CurrentPrice><QuantitySold>1</QuantitySold><ListingStatus>Active</ListingStatus></SellingStatus><ListingDetails><StartTime>${l.startTime}</StartTime><MinimumBestOfferPrice>15.00</MinimumBestOfferPrice></ListingDetails><BestOfferDetails><BestOfferEnabled>true</BestOfferEnabled></BestOfferDetails></Item>`;

function store(nActive: number, settings: Row = {}) {
  ebay.calls = [];
  ebay.items = new Map();
  ebay.active = [];
  invalidateListings(U); // eBay's live list is cached per seller
  for (let i = 1; i <= nActive; i++) {
    ebay.active.push(id(i));
    ebay.items.set(id(i), getItemXml(live(i)));
  }
  return memoryDb({ drafts: [], draft_trash: [], app_settings: [{ user_id: U, auto_import_enabled: true, ebay_import_state: null, ebay_import_lease_until: null, ...settings }] }, { unique });
}
const conn = { userId: U, ebayUserId: "seller", refreshToken: "x", policies: {} };
const step = (db: never, opts: Parameters<typeof runImportStep>[2] = {}) => ebayContext.run(conn, () => runImportStep(db, U, { now: () => NOW, ...opts }));
const mine = (m: ReturnType<typeof memoryDb>) => m.tables.drafts.filter((d) => d.user_id === U);

beforeEach(() => { ebay.calls = []; });

describe("importRow", () => {
  it("keeps eBay's photos, price, quantity, SKU, category, specifics, start date and Best Offer floor; description untouched", () => {
    const r = importRow(live(1), U, "2026-11-26T12:00:00.000Z", "1001");
    expect(r).toMatchObject({
      user_id: U, ebay_listing_id: id(1), title: "Vintage Tee 1", suggested_price: 21, quantity: 3, custom_sku: "1001",
      photo_urls: [`https://i.ebayimg.com/images/g/1/s-l1600.jpg`, `https://i.ebayimg.com/images/g/1b/s-l1600.jpg`],
      thumbnail_url: `https://i.ebayimg.com/images/g/1/s-l1600.jpg`, ebay_listed_at: "2026-08-01T10:00:00.000Z", best_offer_floor: 15,
      imported_from_ebay_at: "2026-11-26T12:00:00.000Z", brand: "Nike", size: "L", description: "<p>From the eBay app</p>",
    });
    expect(r.item_specifics).toMatchObject({ categoryId: "15687", aspects: { Brand: ["Nike"], Size: ["L"] } });
    expect(String(r.description)).not.toContain("lf-store-intro");
    expect(r.ebay_revision_hash).toMatch(/^[0-9a-f]{32}$/);
  });
  it("no Best Offer -> no floor", () => {
    expect(importRow(live(2, { bestOfferEnabled: false }), U, "x", null).best_offer_floor).toBeNull();
  });
});

describe("dedupe", () => {
  it("never creates a second row for the same eBay item (sequential and concurrent)", async () => {
    const m = store(0);
    await importOne(m.db, U, live(1), "t");
    await importOne(m.db, U, live(1), "t");
    await Promise.all([importOne(m.db, U, live(2), "t"), importOne(m.db, U, live(2), "t"), importOne(m.db, U, live(2), "t")]);
    expect(mine(m).map((d) => d.ebay_listing_id).sort()).toEqual([id(1), id(2)]);
  });
  it("links a Listflow draft that already has the SKU instead of copying it", async () => {
    const m = store(0);
    m.tables.drafts.push({ id: "mine", user_id: U, custom_sku: "1001", ebay_listing_id: null, title: "My own draft" });
    const r = await importOne(m.db, U, live(1), "t");
    expect(r).toMatchObject({ kind: "linked", draftId: "mine" });
    expect(mine(m)).toHaveLength(1);
    expect(mine(m)[0]).toMatchObject({ ebay_listing_id: id(1), title: "My own draft" }); // the draft's own content is kept
  });
  it("SKU already on another linked item -> imported without the SKU", async () => {
    const m = store(0);
    m.tables.drafts.push({ id: "old", user_id: U, custom_sku: "1001", ebay_listing_id: "111111111111" });
    const r = await importOne(m.db, U, live(1), "t");
    expect(r.kind).toBe("created");
    expect(mine(m).find((d) => d.ebay_listing_id === id(1))?.custom_sku).toBeNull();
  });
  it("SKU taken by another seller (global unique) -> retried without it", async () => {
    const m = store(0);
    m.tables.drafts.push({ id: "theirs", user_id: "someone-else", custom_sku: "1001", ebay_listing_id: null });
    const r = await importOne(m.db, U, live(1), "t");
    expect(r.kind).toBe("created");
    expect(mine(m)[0].custom_sku).toBeNull();
  });
  it("two overlapping steps: the lease lets one run; the other reports busy and writes nothing", async () => {
    const m = store(30);
    const [a, b] = await Promise.all([step(m.db), step(m.db)]);
    expect([a.status.busy, b.status.busy].filter(Boolean)).toHaveLength(1);
    expect(mine(m)).toHaveLength(30);
    expect(new Set(mine(m).map((d) => d.ebay_listing_id)).size).toBe(30);
  });
});

describe("first-time backfill: batches, progress, resume", () => {
  it("imports a 250-listing store in steps of 80, resumes where it stopped, then reports done", async () => {
    const m = store(250);
    const r1 = await step(m.db, { maxItems: 80 });
    expect(r1.created).toBe(80);
    expect(r1.status).toMatchObject({ backfilling: true, total: 250, inListflow: 80, remaining: 170 });
    const r2 = await step(m.db, { maxItems: 80 });
    expect(r2.status.inListflow).toBe(160);
    // A step cut short by the time budget just leaves the rest for later.
    let t = NOW;
    const cut = await step(m.db, { maxItems: 80, budgetMs: 1, now: () => (t += 5) });
    expect(cut.created).toBeLessThan(80);
    let guard = 0;
    let last = cut;
    while (last.status.backfilling && guard++ < 10) last = await step(m.db, { maxItems: 80 });
    expect(last.status).toMatchObject({ backfilling: false, total: 250, inListflow: 250, remaining: 0, unseen: 250 });
    expect(mine(m)).toHaveLength(250);
    const st = parseImportState(m.tables.app_settings[0].ebay_import_state);
    expect(st.backfillDone).toBe(true);
    expect(st.lastFullAt).toBeTruthy();
    // Done + recently verified: a step with no new candidates doesn't touch eBay.
    ebay.calls = [];
    const idle = await step(m.db, { candidates: [] });
    expect(idle.skipped).toBe("nothing new");
    expect(ebay.calls).toEqual([]);
  });
  it("skips items deleted in Listflow (recycle bin or ignored) and ones listed minutes ago", async () => {
    const m = store(5);
    m.tables.draft_trash.push({ id: "t1", user_id: U, row: { ebay_listing_id: id(1) } });
    await updateIgnoredListings(m.db, U, [id(2)]);
    const r = await step(m.db);
    expect(mine(m).map((d) => d.ebay_listing_id).sort()).toEqual([id(3), id(4), id(5)]);
    expect(r.status).toMatchObject({ total: 3, inListflow: 3, backfilling: false });
    const fresh: Candidate[] = [{ listingId: id(9), title: "x", startTime: new Date(NOW - GRACE_MS / 2).toISOString() }];
    expect(pickMissing(fresh, new Set(), new Set(), [], NOW)).toMatchObject({ todo: [], waiting: 1 });
  });
  it("after the first import, new eBay-app listings come in from the sync pass's list", async () => {
    const m = store(3);
    await step(m.db);
    ebay.items.set(id(50), getItemXml(live(50)));
    ebay.calls = [];
    const r = await step(m.db, { candidates: [{ listingId: id(50), title: "new", seenAt: new Date(NOW - 10 * 60_000).toISOString() }] });
    expect(r.importedIds).toEqual([id(50)]);
    expect(r.status).toMatchObject({ total: 4, inListflow: 4, unseen: 4 });
    expect(ebay.calls).not.toContain("GetMyeBaySelling");
  });
});

describe("failures", () => {
  it("retries quietly, then shows the item once with a single Retry for all", async () => {
    const m = store(2);
    ebay.items.delete(id(2)); // GetItem fails for this one
    for (let i = 0; i < MAX_ATTEMPTS; i++) await step(m.db);
    const s = importStatusView(parseImportState(m.tables.app_settings[0].ebay_import_state), true);
    expect(s.failures.map((f) => f.listingId)).toEqual([id(2)]);
    expect(s.backfilling).toBe(false);
    ebay.items.set(id(2), getItemXml(live(2)));
    const r = await step(m.db, { retry: true, full: true });
    expect(r.importedIds).toEqual([id(2)]);
    expect(r.status.failures).toEqual([]);
  });
});

describe("never writes to eBay", () => {
  it("a whole import uses only read calls", async () => {
    const m = store(40);
    await step(m.db);
    await step(m.db, { retry: true, full: true });
    expect(new Set(ebay.calls)).toEqual(new Set(["GetMyeBaySelling", "GetItem"]));
  });
  it("the import code has no eBay write call in it", () => {
    for (const f of ["ebay-auto-import.ts", "ebay-import-state.ts", "ebay-auto-import-sync.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), "src/lib", f), "utf8");
      expect(src, f).not.toMatch(/\b(Add|Revise|Relist|End|Verify)[A-Za-z]*Item\b|ReviseInventoryStatus|SetStoreCategories|tradingItemCall|publishDraft|updatePrice/);
    }
  });
});

describe("settings", () => {
  it("ON by default; only an explicit false turns it off; a missing column = unavailable", async () => {
    expect((await readImportSettings(memoryDb({ app_settings: [] }).db, U)).enabled).toBe(true);
    expect((await readImportSettings(memoryDb({ app_settings: [{ user_id: U, auto_import_enabled: null }] }).db, U)).enabled).toBe(true);
    expect((await readImportSettings(memoryDb({ app_settings: [{ user_id: U, auto_import_enabled: false }] }).db, U)).enabled).toBe(false);
    const missing = memoryDb({ app_settings: [] }, { failOn: (t) => (t === "app_settings" ? { code: "42703", message: "column app_settings.auto_import_enabled does not exist" } : null) });
    expect(await readImportSettings(missing.db, U)).toMatchObject({ available: false, enabled: false });
  });
  it("switched off: nothing is imported and eBay isn't called", async () => {
    const m = store(5, { auto_import_enabled: false });
    const r = await step(m.db);
    expect(r.skipped).toBe("turned off");
    expect(r.status.enabled).toBe(false);
    expect(mine(m)).toHaveLength(0);
    expect(ebay.calls).toEqual([]);
  });
  it("migration 049 missing: no-op (old banner stays)", async () => {
    const m = memoryDb({ app_settings: [] }, { failOn: (t, op) => (t === "app_settings" && op === "select" ? { code: "42703", message: "column does not exist" } : null) });
    const r = await step(m.db);
    expect(r.status.available).toBe(false);
  });
});

describe("state parsing", () => {
  it("survives junk", () => {
    expect(parseImportState("nope")).toMatchObject({ backfillDone: false, failures: [], ignored: [] });
    expect(parseImportState({ total: -1, failures: [{ listingId: "x" }, { listingId: id(1), attempts: 2 }], ignored: ["1", id(2)] })).toMatchObject({ total: null, failures: [{ listingId: id(1), attempts: 2 }], ignored: [id(2)] });
  });
});
