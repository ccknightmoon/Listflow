import { describe, expect, it } from "vitest";
import { buildCheckItems, checkRegroup, lockReason, parseRegroup, RegroupError, specificsAfter, splitKey } from "./regroup-server";
import { draftPhotosMixed } from "./item-specifics";

const job = (id: string, key: string, draft: string | null, extra: Record<string, unknown> = {}) => ({ id, item_key: key, kind: "analyze", status: "done", draft_id: draft, input: {}, result: {}, ...extra });
const draft = (id: string, photos: string[], extra: Record<string, unknown> = {}) => ({ id, title: `T ${id}`, custom_sku: null, photo_urls: photos, updated_at: `u-${id}`, ebay_listing_id: null, ...extra });

function batch() {
  const jobs = [
    job("j2", "g0004r-01", "B", { input: { checkPhotos: "Only 2 photos: may belong to the item next to it." } }),
    job("j1", "g0004r-00", "A"),
    job("j3", "g0004r-02", "C"),
    job("j4", "g0004r-03", "D"),
    { id: "p1", item_key: "D", kind: "publish", status: "done", draft_id: "D", input: {}, result: {} },
  ];
  const drafts = new Map([
    ["A", draft("A", ["a1", "a2", "a3"])],
    ["B", draft("B", ["b1", "b2"], { item_specifics: { mixedPhotos: true, unsurePhotos: ["b2", "zz"] } })],
    ["C", draft("C", ["c1", "c2", "c3"])],
    ["D", draft("D", ["d1", "d2", "d3"], { ebay_listing_id: "123" })],
  ]);
  return { jobs, drafts };
}

describe("buildCheckItems", () => {
  it("lists items in shot order with locks, holds and unsure photos", () => {
    const { jobs, drafts } = batch();
    const load = buildCheckItems(jobs, drafts);
    expect(load.busy).toBe(false);
    expect(load.items.map((i) => i.draftId)).toEqual(["A", "B", "C", "D"]);
    expect(load.items[1]).toMatchObject({ flagged: true, unsure: ["b2"], note: "Only 2 photos: may belong to the item next to it." });
    expect(load.items[3].locked).toBe("listed");
  });
  it("busy while grouping/analysis runs; an item being listed is locked; joined rows are hidden", () => {
    const { jobs, drafts } = batch();
    jobs.push({ id: "x", item_key: "auto-C", kind: "publish", status: "queued", draft_id: null, input: {}, result: {} });
    jobs.push(job("j5", "g0004r-04", "E", { result: { joined: true } }));
    drafts.set("E", draft("E", ["e1"]));
    const load = buildCheckItems(jobs, drafts);
    expect(load.items.find((i) => i.draftId === "C")?.locked).toBe("being listed");
    expect(load.items.some((i) => i.draftId === "E")).toBe(false);
    jobs.push(job("j6", "g0004r-05", null, { status: "running" }));
    expect(buildCheckItems(jobs, drafts).busy).toBe(true);
  });
  it("lock reasons", () => {
    const d = draft("X", ["x"]);
    expect(lockReason(d, false)).toBeNull();
    expect(lockReason({ ...d, ebay_scheduled_for: "2026-12-16" }, false)).toBe("scheduled");
    expect(lockReason({ ...d, lot_parent_id: "L" }, false)).toBe("lotted");
    expect(lockReason({ ...d, lot_items: [{}] }, false)).toBe("lot");
  });
});

describe("checkRegroup (server re-check of a save)", () => {
  const loaded = (ids = ["A", "B", "C", "D"]) => ids.map((id) => ({ draftId: id, updatedAt: `u-${id}` }));
  it("accepts a valid move and plans it", () => {
    const { jobs, drafts } = batch();
    const now = buildCheckItems(jobs, drafts);
    const { plan } = checkRegroup(now, {
      items: [
        { draftId: "A", fromDraftId: null, photos: ["a1", "a2", "a3", "b1", "b2"] },
        { draftId: "C", fromDraftId: null, photos: ["c1"] },
        { draftId: null, fromDraftId: "C", photos: ["c2", "c3"] },
        { draftId: "D", fromDraftId: null, photos: ["d1", "d2", "d3"] },
      ],
      removed: [], loaded: loaded(), looked: [],
    });
    expect(plan.trash).toEqual(["B"]);
    expect(plan.update).toEqual([
      { draftId: "A", photos: ["a1", "a2", "a3", "b1", "b2"], reread: true },
      { draftId: "C", photos: ["c1"], reread: true },
    ]);
    expect(plan.create).toEqual([{ key: "new-2", fromDraftId: "C", photos: ["c2", "c3"] }]);
  });
  it("409 when something changed elsewhere; 400 when a rule is broken", () => {
    const { jobs, drafts } = batch();
    const now = buildCheckItems(jobs, drafts);
    const same = now.items.map((i) => ({ draftId: i.draftId, fromDraftId: null, photos: i.photos }));
    const stale = [{ draftId: "A", updatedAt: "old" }, ...loaded(["B", "C", "D"])];
    expect(() => checkRegroup(now, { items: same, removed: [], loaded: stale, looked: [] })).toThrow(RegroupError);
    try { checkRegroup(now, { items: same, removed: [], loaded: stale, looked: [] }); } catch (e) { expect((e as RegroupError).status).toBe(409); }
    // A listed item's photos can't change.
    const touchListed = same.map((i) => (i.draftId === "D" ? { ...i, photos: ["d2", "d1", "d3"] } : i));
    try { checkRegroup(now, { items: touchListed, removed: [], loaded: loaded(), looked: [] }); throw new Error("no"); } catch (e) { expect((e as RegroupError).status).toBe(400); }
    // A photo from someone else's draft.
    const foreign = same.map((i) => (i.draftId === "A" ? { ...i, photos: [...i.photos, "other-user-photo"] } : i));
    expect(() => checkRegroup(now, { items: foreign, removed: [], loaded: loaded(), looked: [] })).toThrow(/outside/);
    // A lost photo.
    const lost = same.map((i) => (i.draftId === "A" ? { ...i, photos: ["a1"] } : i));
    expect(() => checkRegroup(now, { items: lost, removed: [], loaded: loaded(), looked: [] })).toThrow(/missing/);
  });
  it("refuses a save while the batch is still running", () => {
    const { jobs, drafts } = batch();
    jobs.push(job("j9", "g0009", null, { status: "queued" }));
    const now = buildCheckItems(jobs, drafts);
    expect(() => checkRegroup(now, { items: [], removed: [], loaded: [], looked: [] })).toThrow(/still being worked on/);
  });
});

describe("body + specifics helpers", () => {
  it("parses only a well-formed body", () => {
    expect(parseRegroup({ items: [] })).toBeNull();
    expect(parseRegroup({ items: [{ draftId: null, fromDraftId: null, photos: ["a"] }], loaded: [] })).toBeNull();
    expect(parseRegroup({ items: [{ draftId: "A", photos: ["a"] }], loaded: [{ draftId: "A", updatedAt: "u" }] })).toEqual({
      items: [{ draftId: "A", fromDraftId: null, photos: ["a"] }], removed: [], loaded: [{ draftId: "A", updatedAt: "u" }], looked: [],
    });
  });
  it("clears holds, and a re-read holds the item until the AI is done", () => {
    const raw = { categoryId: "123", aspects: { Brand: ["X"] }, measurements: [], mixedPhotos: true, unsurePhotos: ["p"] };
    const cleared = specificsAfter(raw, false);
    expect(cleared).toMatchObject({ categoryId: "123", aspects: { Brand: ["X"] } });
    expect(cleared).not.toHaveProperty("mixedPhotos");
    expect(cleared).not.toHaveProperty("unsurePhotos");
    expect(draftPhotosMixed(cleared)).toBe(false);
    const held = specificsAfter(null, true);
    expect(held).toMatchObject({ rereading: true });
    expect(draftPhotosMixed(held)).toBe(true);
  });
  it("split job keys sort right after their source and stay short", () => {
    expect(splitKey("g0004r-02", 0, "ab12") > "g0004r-02").toBe(true);
    expect(splitKey("g0004r-02", 0, "ab12") < "g0004r-03").toBe(true);
    expect(splitKey("x".repeat(80), 1, "ab12").length).toBe(64);
  });
});
