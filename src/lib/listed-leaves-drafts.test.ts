// Dec 1, 2026 bug: an item listed from Batch upload stayed open as a draft,
// and after reopening the app the recovered batch ("continue") showed it
// again -- and saved its stale copy over the listed item's row -- although
// it was live on eBay. These tests pin the fix end to end.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";
import { memoryDb } from "@/test/memory-db";

const { state } = vi.hoisted(() => ({ state: { db: null as unknown } }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ user: { id: "u1" }, supabase: state.db, unauthorized: null as null | NextResponse }),
}));
vi.mock("@/lib/jobs/supabase-store", () => ({ serviceDb: () => state.db }));
vi.mock("@/lib/ebay-inventory", () => ({ tradingRequest: async () => ({ status: 200, body: "<Ack>Failure</Ack>" }) }));

import { PATCH } from "@/app/api/drafts/[id]/route";
import { GET as STATUS } from "@/app/api/drafts/status/route";
import { saveListingLink } from "@/lib/listing-link";
import { checkRecovery, listedFromServer, unfinishedCount, type BatchRecoverySnapshot } from "@/lib/batch-recovery";
import { afterListedOnEbay, pruneDraftsCopy, readListed, withoutListed } from "@/lib/listed-local";
import { draftByTitleAndTime, draftIdFromListflowSku, importOne } from "@/lib/ebay-auto-import";
import type { LiveItem } from "@/lib/ebay-item";

const U = "u1";
const A = "6dbf996a-f066-459c-963c-91d578081875"; // the item that got listed
const B = "1c2d3e4f-0000-4000-8000-000000000002"; // still a draft
const unique = [
  { table: "drafts", cols: ["user_id", "ebay_listing_id"], name: "drafts_user_listing_unique" },
  { table: "drafts", cols: ["user_id", "custom_sku"], name: "drafts_user_sku_unique" },
];
const draftsOnly = (rows: Array<Record<string, unknown>>) => rows.filter((d) => d.user_id === U && (d.ebay_listing_id ?? null) === null);

let m: ReturnType<typeof memoryDb>;
beforeEach(() => {
  m = memoryDb({
    drafts: [
      { id: A, user_id: U, title: "Vtg Lacoste Polo 4XL", custom_sku: "1747", ebay_listing_id: null, updated_at: "2026-11-26T13:27:12Z" },
      { id: B, user_id: U, title: "UFC Graphic Tee XL", custom_sku: null, ebay_listing_id: null, updated_at: "2026-11-25T06:55:19Z" },
    ],
    app_settings: [{ user_id: U }],
  }, { unique });
  state.db = m.db;
});

describe("publish success -> no longer a draft", () => {
  it("saving the link moves the row out of Drafts (server truth: ebay_listing_id is null)", async () => {
    expect(draftsOnly(m.tables.drafts).map((d) => d.id)).toEqual([A, B]);
    const r = await saveListingLink(m.db, U, A, "168888305919", {}, { delayMs: 0 });
    expect(r.ok).toBe(true);
    expect(draftsOnly(m.tables.drafts).map((d) => d.id)).toEqual([B]);
    expect(m.tables.drafts.find((d) => d.id === A)).toMatchObject({ ebay_listing_id: "168888305919" });
    expect(m.tables.drafts.find((d) => d.id === A)?.ebay_listed_at).toBeTruthy();
  });
});

describe("a stale draft copy can't overwrite a listed item", () => {
  const patch = (id: string, body: unknown) =>
    PATCH(new Request(`http://x/api/drafts/${id}`, { method: "PATCH", body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id }) });

  it("Batch upload's save (onlyIfDraft) on a listed item changes nothing and says it's listed", async () => {
    m.tables.drafts[0].ebay_listing_id = "168888305919";
    const res = await patch(A, { title: "OLD batch title", onlyIfDraft: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ alreadyListed: true, listingId: "168888305919", url: "https://www.ebay.com/itm/168888305919" });
    expect(m.tables.drafts[0].title).toBe("Vtg Lacoste Polo 4XL");
  });
  it("still saves a real draft normally", async () => {
    const res = await patch(B, { title: "UFC Tee XL Black", onlyIfDraft: true });
    expect(res.status).toBe(200);
    expect(m.tables.drafts[1].title).toBe("UFC Tee XL Black");
  });
  it("the editor (no flag) can still edit a live item", async () => {
    m.tables.drafts[0].ebay_listing_id = "168888305919";
    const res = await patch(A, { title: "Edited live" });
    expect(res.status).toBe(200);
    expect(m.tables.drafts[0].title).toBe("Edited live");
  });
});

describe("resume list is built from the server, listed items excluded", () => {
  const snapshot = (over: Partial<BatchRecoverySnapshot> = {}): BatchRecoverySnapshot => ({
    step: "results", photos: [{}, {}, {}], groups: [[0], [1], [2]],
    results: [{ suggestedTitle: "Lacoste" }, { suggestedTitle: "UFC" }, { error: "AI failed" }],
    customPrices: {}, customSkus: {}, draftIds: { 0: A, 1: B }, ...over,
  });

  it("GET /api/drafts/status reports which remembered drafts are on eBay", async () => {
    m.tables.drafts[0].ebay_listing_id = "168888305919";
    const res = await STATUS(new Request(`http://x/api/drafts/status?ids=${A},${B},not-a-uuid,${"0".repeat(8)}-0000-4000-8000-000000000000`) as never);
    const body = (await res.json()) as { items: Array<{ id: string; exists: boolean; ebayListingId: string | null }> };
    expect(body.items.map(({ id, exists, ebayListingId }) => ({ id, exists, ebayListingId }))).toEqual([
      { id: A, exists: true, ebayListingId: "168888305919" },
      { id: B, exists: true, ebayListingId: null },
      { id: "00000000-0000-4000-8000-000000000000", exists: false, ebayListingId: null },
    ]);
  });
  it("a listed item comes back as Listed, and only the rest count as unfinished", () => {
    const c = checkRecovery(snapshot(), [{ id: A, exists: true, ebayListingId: "168888305919" }, { id: B, exists: true, ebayListingId: null }]);
    expect(c?.listed).toEqual({ 0: "https://www.ebay.com/itm/168888305919" });
    expect(c?.unfinished).toBe(1);
  });
  it("nothing left to list -> no 'continue' prompt at all", () => {
    expect(checkRecovery(snapshot(), [{ id: A, exists: true, ebayListingId: "1" }, { id: B, exists: true, ebayListingId: "2" }])).toBeNull();
  });
  it("the server wins over the phone: an item the phone thought listed but the server says is a draft again is unfinished", () => {
    const c = checkRecovery(snapshot({ listedUrls: { 1: "https://www.ebay.com/itm/9" } }), [{ id: A, exists: true, ebayListingId: null }, { id: B, exists: true, ebayListingId: null }]);
    expect(c?.listed).toEqual({});
    expect(c?.unfinished).toBe(2);
  });
  it("offline: falls back to what the phone recorded (listed items stay excluded)", () => {
    const c = checkRecovery(snapshot({ listedUrls: { 0: "https://www.ebay.com/itm/168888305919" } }), null);
    expect(c?.unfinished).toBe(1);
    expect(listedFromServer({ 0: A }, [], { 0: "u" })).toEqual({ 0: "u" });
    // An item still being analysed when the page died counts too (no work lost, Dec 2026).
    expect(unfinishedCount([{}, { pending: true }, { error: "x" }, {}], { 3: true })).toBe(2);
  });
  it("a batch still at the upload step is kept", () => {
    expect(checkRecovery(snapshot({ step: "upload", results: [], draftIds: {} }), null)).not.toBeNull();
  });
});

describe("device copies forget a listed draft", () => {
  it("prunes the instant-paint Drafts copy and remembers the item", () => {
    const store = new Map<string, string>();
    const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; } };
    const events: string[] = [];
    vi.stubGlobal("localStorage", ls);
    vi.stubGlobal("window", { dispatchEvent: (e: Event) => { events.push(e.type); return true; } });
    try {
      store.set("listflow:snap:v1:drafts", JSON.stringify({ userId: U, savedAt: Date.now() - 1000, value: { drafts: [{ id: A }, { id: B }], total: 2 } }));
      store.set("listflow:snap:v1:store", "x");
      store.set("listflow:snap:v1:home", "x");
      afterListedOnEbay([A]);
      expect(JSON.parse(store.get("listflow:snap:v1:drafts")!).value).toEqual({ drafts: [{ id: B }], total: 1 });
      expect(store.has("listflow:snap:v1:store")).toBe(false);
      expect(store.has("listflow:snap:v1:home")).toBe(false);
      expect(A in readListed()).toBe(true);
      expect(events).toEqual(["listflow:counts-changed", "listflow:ebay-changed"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("withoutListed hides only copies older than the listing (an ended item can come back)", () => {
    const t = { [A]: 2000 };
    expect(withoutListed([{ id: A }, { id: B }], t, 1000).map((d) => d.id)).toEqual([B]);
    expect(withoutListed([{ id: A }, { id: B }], t, 3000).map((d) => d.id)).toEqual([A, B]);
    expect(withoutListed([{ id: B, ebay_listing_id: "1" }], {}, 0)).toEqual([]);
    expect(pruneDraftsCopy({ drafts: [{ id: A }], total: 40 }, [A])).toEqual({ drafts: [], total: 39 });
  });
});

describe("link-save failure -> reconciled by the sync, never duplicated", () => {
  const live = (over: Partial<LiveItem> = {}): LiveItem => ({
    itemId: "168888305919", title: "Vtg Lacoste Polo 4XL", descriptionHtml: "<p>x</p>", price: 27.99, quantity: 1, quantitySold: 0,
    sku: "1747", conditionId: 3000, conditionName: "Pre-owned", conditionDescription: null, categoryId: "185101", categoryName: "Polos",
    specifics: {}, pictures: ["https://i.ebayimg.com/images/g/a/s-l1600.jpg"], storeCategoryId: null, status: "Active",
    startTime: "2026-11-26T13:27:16.000Z", endTime: null, watchCount: 0, inventoryModel: false, bestOfferEnabled: false, minimumBestOfferPrice: null, ...over,
  });
  const rowsFor = (itemId: string) => m.tables.drafts.filter((d) => d.ebay_listing_id === itemId);

  it("same SKU: the existing draft is linked (Live), no second row; running again changes nothing", async () => {
    expect(await importOne(m.db, U, live(), "2026-11-26T13:30:00Z")).toMatchObject({ kind: "linked", draftId: A });
    expect(await importOne(m.db, U, live(), "2026-11-26T13:35:00Z")).toMatchObject({ kind: "exists", draftId: A });
    expect(rowsFor("168888305919").map((d) => d.id)).toEqual([A]);
    expect(m.tables.drafts).toHaveLength(2);
    expect(draftsOnly(m.tables.drafts).map((d) => d.id)).toEqual([B]);
  });
  it("older automatic SKU (listflow-<draft id>) links that draft", async () => {
    m.tables.drafts[0].custom_sku = null;
    expect(draftIdFromListflowSku(`listflow-${A}`)).toBe(A);
    expect(draftIdFromListflowSku(`listflow${A.replace(/-/g, "")}`)).toBe(A);
    expect(draftIdFromListflowSku("1747")).toBeNull();
    expect(await importOne(m.db, U, live({ sku: `listflow-${A}` }), "t")).toMatchObject({ kind: "linked", draftId: A });
    expect(m.tables.drafts).toHaveLength(2);
  });
  it("no SKU: same title saved just before the listing started -> linked by title + time", async () => {
    m.tables.drafts[0].custom_sku = null;
    expect(await importOne(m.db, U, live({ sku: null, title: "VTG lacoste polo 4xl" }), "t")).toMatchObject({ kind: "linked", draftId: A });
    expect(m.tables.drafts).toHaveLength(2);
  });
  it("title + time never guesses: two drafts with that title, or one saved long before -> imported as its own item", () => {
    const l = { title: "Vtg Lacoste Polo 4XL", startTime: "2026-11-26T13:27:16Z" };
    expect(draftByTitleAndTime([{ id: "1", title: "Vtg Lacoste Polo 4XL", updated_at: "2026-11-26T13:00:00Z" }, { id: "2", title: "vtg lacoste polo 4XL", updated_at: "2026-11-26T12:00:00Z" }], l)).toBeNull();
    expect(draftByTitleAndTime([{ id: "1", title: "Vtg Lacoste Polo 4XL", updated_at: "2026-11-20T13:00:00Z" }], l)).toBeNull();
    expect(draftByTitleAndTime([{ id: "1", title: "Vtg Lacoste Polo 4XL Beige", updated_at: "2026-11-26T13:00:00Z" }], l)).toBeNull();
    expect(draftByTitleAndTime([{ id: "1", title: "Vtg Lacoste Polo 4XL", updated_at: "2026-11-26T13:00:00Z" }], l)).toBe("1");
  });
  it("after a failed link save, the publish's own retry and the import can't both win: exactly one row", async () => {
    await importOne(m.db, U, live(), "t");
    const r = await saveListingLink(m.db, U, A, "168888305919", {}, { delayMs: 0 });
    expect(r.ok).toBe(true);
    expect(rowsFor("168888305919")).toHaveLength(1);
  });
});

describe("Batch upload wiring (source contract)", () => {
  it("saves are draft-only, recovery is checked with the server, and a listed card closes", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/batch-upload/page.tsx"), "utf8");
    expect(src).toContain("onlyIfDraft: true");
    expect(src).toContain("/api/drafts/status?ids=");
    expect(src).toContain("checkRecovery(raw, statuses)");
    expect(src).toMatch(/if \(listStatus\[i\] === "listed"\) \{\s*return \(/);
    expect(src).toContain("Listed ✓");
    expect(src).toContain("View on eBay");
    expect(src).toContain("afterListedOnEbay([draftId])");
    expect(src).toMatch(/if \(listedRef\.current\[index\]\) return/);
    for (const f of ["src/app/new-listing/page.tsx", "src/app/drafts/[id]/page.tsx", "src/components/inventory/DraftsView.tsx", "src/lib/publish-queue.ts"]) {
      expect(fs.readFileSync(path.join(process.cwd(), f), "utf8")).toContain("afterListedOnEbay(");
    }
  });
});
