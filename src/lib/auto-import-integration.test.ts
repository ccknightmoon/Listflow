// The automatic eBay import working with everything around it: paging past
// PostgREST's 1,000-row cap, recycle bin, two-way sync, Update on eBay
// (quantity, store intro), Listflow's own publish racing the import, Home counts.
import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/ebay-inventory", () => ({ tradingRequest: async () => ({ status: 200, body: "<Ack>Failure</Ack>" }) }));

import { memoryDb } from "@/test/memory-db";
import { selectAllRows } from "@/lib/db-pages";
import { trashDrafts, restoreDrafts } from "@/lib/draft-trash";
import { parseImportState } from "@/lib/ebay-import-state";
import { importAfterSync } from "@/lib/ebay-auto-import-sync";
import { dropUntouchedImportCopy, saveListingLink } from "@/lib/listing-link";
import { draftQuantity } from "@/lib/trading-publish";
import { finalizeListingDescription } from "@/lib/store-intro";
import { fieldsFromEbay } from "@/lib/ebay-sync";
import { agingSummary, attentionItems, allCaughtUp } from "@/lib/attention";
import { countStaleBoth, type SortedPage } from "@/lib/dashboard-summary";

const U = "u1";
const unique = [{ table: "drafts", cols: ["user_id", "ebay_listing_id"], name: "drafts_user_listing_unique" }];

describe("selectAllRows (PostgREST returns at most 1,000 rows)", () => {
  it("reads all 2,500 rows in pages", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ id: String(i).padStart(5, "0"), user_id: U }));
    const m = memoryDb({ drafts: rows });
    const plain = (await (m.db as never as { from: (t: string) => PromiseLike<{ data: unknown[] }> }).from("drafts")).data;
    expect(plain).toHaveLength(1000); // the trap
    const r = await selectAllRows(() => (m.db as never as { from: (t: string) => { select: (c: string) => unknown } }).from("drafts").select("id"));
    expect(r.data).toHaveLength(2500);
    expect(new Set(r.data.map((x) => (x as { id: string }).id)).size).toBe(2500);
  });
});

describe("recycle bin", () => {
  it("deleting an imported item keeps it from being re-imported; restoring undoes that", async () => {
    const m = memoryDb({ drafts: [{ id: "d1", user_id: U, ebay_listing_id: "256000000001", photo_urls: [] }], draft_trash: [], app_settings: [{ user_id: U, auto_import_enabled: true }] }, { unique });
    await trashDrafts(m.db, m.db, U, ["d1"], "https://x.supabase.co", Date.now());
    expect(parseImportState(m.tables.app_settings[0].ebay_import_state).ignored).toEqual(["256000000001"]);
    await restoreDrafts(m.db, U, ["d1"]);
    expect(parseImportState(m.tables.app_settings[0].ebay_import_state).ignored).toEqual([]);
    expect(m.tables.drafts).toHaveLength(1);
  });
});

describe("sync pass glue", () => {
  it("auto-import unavailable (no migration) -> status null = old banner; never throws", async () => {
    const m = memoryDb({ app_settings: [] }, { failOn: (t, op) => (t === "app_settings" && op === "select" ? { code: "42703", message: "column does not exist" } : null) });
    const st = { lastRunAt: null, lastChangeAt: null, lastError: null, unlinked: [{ listingId: "256000000009", title: "x", seenAt: "" }] };
    const r = await importAfterSync(m.db, U, st, true);
    expect(r.status).toBeNull();
    expect(r.syncState.unlinked).toHaveLength(1);
  });
  it("switched off -> the alert list is left as it was", async () => {
    const m = memoryDb({ app_settings: [{ user_id: U, auto_import_enabled: false }] });
    const st = { lastRunAt: null, lastChangeAt: null, lastError: null, unlinked: [{ listingId: "256000000009", title: "x", seenAt: "" }] };
    const r = await importAfterSync(m.db, U, st, true);
    expect(r.status?.enabled).toBe(false);
    expect(r.syncState.unlinked).toHaveLength(1);
  });
});

describe("Listflow's own publish vs. the import", () => {
  it("an untouched import copy gives way to the draft that was just published", async () => {
    const t = "2026-11-26T12:00:00.000Z";
    const m = memoryDb({ drafts: [
      { id: "copy", user_id: U, ebay_listing_id: "256000000001", imported_from_ebay_at: t, updated_at: t },
      { id: "real", user_id: U, ebay_listing_id: null },
    ] }, { unique });
    const r = await saveListingLink(m.db, U, "real", "256000000001", {}, { delayMs: 0 });
    expect(r.ok).toBe(true);
    expect(m.tables.drafts.map((d) => d.id)).toEqual(["real"]);
  });
  it("an import copy the seller already edited is never removed", async () => {
    const m = memoryDb({ drafts: [{ id: "copy", user_id: U, ebay_listing_id: "256000000001", imported_from_ebay_at: "2026-11-26T12:00:00Z", updated_at: "2026-11-26T13:00:00Z" }] }, { unique });
    expect(await dropUntouchedImportCopy(m.db, U, "real", "256000000001")).toBe(false);
    expect(m.tables.drafts).toHaveLength(1);
  });
});

describe("Update on eBay for imported items", () => {
  it("keeps the listing's own quantity (Listflow items stay 1)", () => {
    expect(draftQuantity({ quantity: 5 })).toBe(5);
    expect(draftQuantity({ quantity: null })).toBe(1);
    expect(draftQuantity({})).toBe(1);
    expect(draftQuantity({ quantity: 0 })).toBe(1);
  });
  it("store intro is added once, even when updated again and again", () => {
    const prefs = { storeIntro: "Thanks for shopping!", measurementsSeePhotos: false };
    const once = finalizeListingDescription("<p>From the eBay app</p>", prefs);
    expect(once).toContain("Thanks for shopping!");
    expect(finalizeListingDescription(once, prefs)).toBe(once);
    expect(once.match(/lf-store-intro/g)?.length).toBe(finalizeListingDescription(once, prefs).match(/lf-store-intro/g)?.length);
  });
  it("eBay-app quantity edits flow into the item (two-way sync)", () => {
    const f = fieldsFromEbay({ itemId: "1", title: "t", descriptionHtml: "", price: 5, quantity: 4, quantitySold: 0, sku: null, conditionId: null, conditionName: null, conditionDescription: null, categoryId: null, categoryName: null, specifics: {}, pictures: [], storeCategoryId: null, status: "Active", startTime: null, endTime: null, watchCount: null, inventoryModel: false });
    expect(f.quantity).toBe(4);
  });
});

describe("Home: a big imported store doesn't drown 'Needs attention'", () => {
  const DAY = 86_400_000;
  const NOW = Date.parse("2026-11-26T12:00:00Z");
  // 1,248 listings oldest-first: 1,000 older than 37 days, 18 between 30-37, the rest newer.
  const starts = [
    ...Array.from({ length: 1000 }, (_, i) => new Date(NOW - (400 - i * 0.3) * DAY).toISOString()),
    ...Array.from({ length: 18 }, (_, i) => new Date(NOW - (36.5 - i * 0.3) * DAY).toISOString()),
    ...Array.from({ length: 230 }, (_, i) => new Date(NOW - (29 - i * 0.1) * DAY).toISOString()),
  ].sort();
  const page = async (p: number): Promise<SortedPage> => ({ total: starts.length, startTimes: starts.slice((p - 1) * 25, p * 25) });
  it("counts the whole pile and only the ones that crossed 30 days this week", async () => {
    expect(await countStaleBoth(page, NOW)).toEqual({ stale: 1018, newlyStale: 18 });
  });
  it("the pile is a quiet line; only the weekly ones are a to-do", () => {
    const counts = { toShip: 2, offers: 0, questions: 1, failedListings: 0, draftsNeedPhoto: 0, draftsNeedPrice: 0, stale: 18 };
    const items = attentionItems(counts);
    expect(items.reduce((a, i) => a + i.count, 0)).toBe(21);
    expect(items.find((i) => i.key === "stale")?.label).toBe("Listings turned 30 days this week");
    expect(agingSummary(1018)).toEqual({ text: "1,018 listings live 30+ days", href: "/inventory?status=live&filter=stale" });
    expect(agingSummary(0)).toBeNull();
    expect(allCaughtUp({ ...counts, toShip: 0, questions: 0, stale: 0 })).toBe(true);
  });
});
