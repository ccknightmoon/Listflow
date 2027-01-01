import { describe, expect, it, vi } from "vitest";
import { oldSizeInText, parseTagAnswer, readOne, reviseInput, runRow, sendOne, undoOne, WaitError, type CleanupDeps } from "./listing-cleanup-server";
import { cleanupView, newRows, type Found, type FixRow } from "./listing-cleanup-store";
import { buildTradingItemXml } from "./trading-listing";
import { fakeDb } from "@/test/fake-db";
import type { LiveItem } from "./ebay-item";
import type { AspectDef } from "./item-specifics";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const live = (o: Partial<LiveItem> = {}): LiveItem => ({
  itemId: "111", title: "Vintage Bear Tee Large", descriptionHtml: "<p>Nice tee</p>", price: 25, quantity: 1, quantitySold: 0, sku: "7", conditionId: 3000, conditionName: null, conditionDescription: null,
  categoryId: "15687", categoryName: "Clothing, Shoes & Accessories:Men:Men's Clothing:Shirts:T-Shirts", specifics: { Brand: ["Unbranded"], Size: ["L"], Color: ["Blue"] },
  pictures: ["p0", "p1"], storeCategoryId: null, status: "Active", startTime: null, endTime: null, watchCount: null, inventoryModel: false, ...o,
});
const row = (o: Partial<FixRow> = {}): FixRow => ({
  user_id: "u", draft_id: "d1", listing_id: "111", status: "reading", kind: "brand", sure: false, title: "t", sku: "7", thumbnail: null, price: 25, fix: null, before: null, undo: null, notes: [], tag_photo: null, error: null,
  attempts: 1, run_after: new Date(NOW).toISOString(), locked_until: null, done_at: null, ...o,
});
const defs: AspectDef[] = [{ name: "Brand", required: false, recommended: false, mode: "FREE_TEXT", multi: false, values: ["Hanes"] }];
const FIX = { set: { Brand: ["Hanes"] } }, BEFORE = { set: { Brand: ["Unbranded"] } };

/** A pretend eBay holding one listing. */
function world(start: LiveItem | { error: string }, o: Partial<CleanupDeps> = {}) {
  const w = { item: start, sent: [] as string[], undo: null as unknown };
  const deps: CleanupDeps = {
    getLive: async () => w.item,
    listingNow: async () => "111",
    readTags: async () => ({ read: { brand: "HANES", size: "L", sizeLine: "L", tagText: "", clear: true, madeFor: "", seen: true, material: "" }, tagPhoto: "p1" }),
    defs: async () => defs,
    findCategory: async () => null,
    send: vi.fn(async (item) => {
      w.sent.push(buildTradingItemXml(item));
      w.item = { ...(w.item as LiveItem), ...(item.title ? { title: item.title } : {}), ...(item.aspects ? { specifics: item.aspects } : {}) };
      return { ok: true, errors: [], itemId: "111" } as never;
    }),
    saveUndo: vi.fn(async (_r, u) => { w.undo = u; }),
    saveDraft: vi.fn(async () => undefined),
    now: () => NOW,
    ...o,
  };
  return { w, deps };
}

describe("reading one listing", () => {
  it("suggests the tag's brand and sends nothing", async () => {
    const { w, deps } = world(live());
    expect(await readOne(row(), deps)).toMatchObject({ status: "ready", sure: true, fix: { set: { Brand: ["Hanes"] } }, before: BEFORE, tag_photo: "p1" });
    expect(w.sent).toEqual([]);
  });
  it("uses the listing's number of today after a relist", async () => {
    const getLive = vi.fn(async () => live({ itemId: "222" }));
    const { deps } = world(live(), { getLive, listingNow: async () => "222" });
    expect(await readOne(row(), deps)).toMatchObject({ listing_id: "222" });
    expect(getLive).toHaveBeenCalledWith("222");
  });
  it("no AI when eBay is already fine, or the listing ended", async () => {
    const readTags = vi.fn();
    expect(await readOne(row(), world(live({ specifics: { Brand: ["Hanes"], Size: ["L"] } }), { readTags }).deps)).toMatchObject({ status: "nothing" });
    expect(await readOne(row(), world(live({ status: "Completed" }), { readTags }).deps)).toMatchObject({ status: "nothing" });
    expect(readTags).not.toHaveBeenCalled();
  });
  it("no tag in the photos: left alone", async () => {
    const { deps } = world(live(), { readTags: async () => ({ read: parseTagAnswer({}, ["p0"]).read, tagPhoto: null }) });
    expect(await readOne(row(), deps)).toMatchObject({ status: "nothing", notes: ["No tag found in the photos."] });
  });
  it("points out an old size in the description", () => {
    expect(oldSizeInText("<p>Size: L</p>", "XL")).toBe("L");
    expect(oldSizeInText("<p>Size: Extra nice</p>", "XL")).toBeNull();
    expect(oldSizeInText("<p>Size XL</p>", "XL")).toBeNull();
  });
});

describe("sending an approved fix", () => {
  it("sends only the specifics, keeps every other one, saves Undo first", async () => {
    const { w, deps } = world(live());
    expect(await sendOne(row({ status: "sending", fix: FIX, before: BEFORE }), deps)).toMatchObject({ status: "done", undo: BEFORE });
    expect(w.undo).toEqual(BEFORE);
    expect((deps.saveUndo as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]).toBeLessThan((deps.send as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]);
    expect(w.sent[0]).toContain("Hanes");
    expect(w.sent[0]).toContain("Blue");
    expect(w.sent[0]).not.toMatch(/<(Title|Description|StartPrice|Quantity|PictureDetails|SellerProfiles|ConditionID|SKU|PrimaryCategory|BestOffer)/);
  });
  it("leaves it alone when the seller changed it on eBay since", async () => {
    const { w, deps } = world(live({ specifics: { Brand: ["Gildan"], Size: ["L"] } }));
    expect(await sendOne(row({ status: "sending", fix: FIX, before: BEFORE }), deps)).toMatchObject({ status: "failed", error: expect.stringContaining("changed on eBay since") });
    expect(w.sent).toEqual([]);
  });
  it("already on eBay (a cut-off call): done without sending again", async () => {
    const { w, deps } = world(live({ specifics: { Brand: ["Hanes"] } }));
    expect(await sendOne(row({ status: "sending", fix: FIX, before: BEFORE, undo: BEFORE }), deps)).toMatchObject({ status: "done" });
    expect(w.sent).toEqual([]);
  });
  it("an open offer is said in plain words", async () => {
    const { deps } = world(live(), { send: async () => ({ ok: false, errors: [{ code: "1", severity: "Error", short: "Not allowed", long: "Item has a pending Best Offer", params: [] }] }) as never });
    const r = await sendOne(row({ status: "sending", fix: FIX, before: BEFORE }), deps);
    expect(r).toMatchObject({ status: "failed", undo: null });
    expect(r.error).toMatch(/open offer/);
  });
  it("nothing goes out when Undo couldn't be saved", async () => {
    const { w, deps } = world(live(), { saveUndo: async () => { throw new Error("no"); } });
    await expect(sendOne(row({ status: "sending", fix: FIX, before: BEFORE }), deps)).rejects.toThrow();
    expect(w.sent).toEqual([]);
  });
  it("a title fix goes out as the title alone", () => {
    const xml = buildTradingItemXml(reviseInput({ title: "a", categoryId: "1", categoryPath: "", aspects: { Brand: ["X"] }, listingId: "111" }, { title: "New title", set: {} }));
    expect(xml).toContain("New title");
    expect(xml).not.toMatch(/ItemSpecifics|Description|PrimaryCategory/);
  });
});

describe("Undo", () => {
  const done = row({ status: "undoing", fix: FIX, before: BEFORE, undo: BEFORE, done_at: new Date(NOW).toISOString() });
  it("puts back what was there", async () => {
    const { w, deps } = world(live({ specifics: { Brand: ["Hanes"], Size: ["L"], Color: ["Blue"] } }));
    expect(await undoOne(done, deps)).toMatchObject({ status: "undone" });
    expect((w.item as LiveItem).specifics).toMatchObject({ Brand: ["Unbranded"], Color: ["Blue"] });
  });
  it("keeps an edit made on eBay since", async () => {
    const { w, deps } = world(live({ specifics: { Brand: ["Gildan"] } }));
    expect(await undoOne(done, deps)).toMatchObject({ status: "done", error: expect.stringContaining("edited on eBay since") });
    expect(w.sent).toEqual([]);
  });
});

describe("the worker", () => {
  it("waits without using up a try, and pauses every read when the AI says stop", async () => {
    const r = row({ attempts: 1 }), other = row({ draft_id: "d2", status: "to_read" });
    const f = fakeDb({ listing_fixes: [r, other] as never });
    const { deps } = world(live(), { readTags: async () => { throw new WaitError("Paused", 3_600_000, true); } });
    expect(await runRow(f.db, { ...r }, deps)).toBe("to_read");
    expect(r).toMatchObject({ status: "to_read", attempts: 0 });
    expect(Date.parse(other.run_after)).toBe(NOW + 3_600_000);
  });
  it("an unexpected error is tried again, then shown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = row({ status: "sending", fix: FIX, before: BEFORE, attempts: 1 });
    const { deps } = world({ error: "down" });
    expect(await runRow(fakeDb({ listing_fixes: [r] as never }).db, { ...r }, deps)).toBe("queued");
    const last = row({ status: "sending", fix: FIX, before: BEFORE, attempts: 3 });
    expect(await runRow(fakeDb({ listing_fixes: [last] as never }).db, { ...last }, deps)).toBe("failed");
  });
});

describe("the screen", () => {
  const found = (id: string, kind: "kids" | "brand"): Found => ({ problems: [kind], row: { id, custom_sku: id, title: "Tee", brand: null, size: null, thumbnail_url: null, suggested_price: 20, ebay_listing_id: "9", aspects: {}, category_id: null, category_path: null, no_tag: null } });
  it("counts what's new, drops sold items, and never offers a looked-at one twice", () => {
    const rows = [row({ draft_id: "a", status: "ready", fix: FIX, before: BEFORE, sure: true }), row({ draft_id: "sold", status: "ready", fix: FIX, before: BEFORE })];
    const v = cleanupView(rows, { found: [found("a", "brand"), found("b", "kids")], liveIds: new Set(["a", "b"]) }, NOW);
    expect(v.toCheck).toMatchObject({ total: 1, byKind: { kids: 1 } });
    expect(v.ready.map((c) => c.id)).toEqual(["a"]);
    expect(newRows("u", [found("a", "brand"), found("b", "kids")], new Set(["a"]), 25)).toMatchObject([{ draft_id: "b", status: "to_read" }]);
  });
  it("Undo is offered for a week", () => {
    const at = (days: number) => cleanupView([row({ status: "done", fix: FIX, before: BEFORE, undo: BEFORE, done_at: new Date(NOW - days * 86_400_000).toISOString() })], null, NOW).done[0].canUndo;
    expect(at(6)).toBe(true);
    expect(at(8)).toBe(false);
  });
});
