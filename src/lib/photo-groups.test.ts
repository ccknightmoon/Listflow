import { describe, expect, it } from "vitest";
import {
  joinWithNext, layoutChanged, layoutProblems, makeCover, MAX_ITEM_PHOTOS, moveToNeighbour, movePhotos, newItemFrom,
  regroupPlan, removePhotos, restorePhoto, splitAt, type PhotoLayout,
} from "./photo-groups";

const L = (): PhotoLayout => ({
  items: [
    { key: "A", draftId: "A", fromDraftId: null, photos: ["a1", "a2", "a3"], locked: null },
    { key: "B", draftId: "B", fromDraftId: null, photos: ["b1", "b2", "b3", "b4"], locked: null },
    { key: "C", draftId: "C", fromDraftId: null, photos: ["c1", "c2"], locked: null },
  ],
  removed: [],
});

describe("photo moves", () => {
  it("moves photos to the previous item's end and the next item's start, in shot order", () => {
    const base = L();
    const prev = moveToNeighbour(base, ["b2", "b1"], "prev");
    expect(prev.items[0].photos).toEqual(["a1", "a2", "a3", "b1", "b2"]);
    expect(prev.items[1].photos).toEqual(["b3", "b4"]);
    const next = moveToNeighbour(base, ["b4"], "next");
    expect(next.items[2].photos).toEqual(["b4", "c1", "c2"]);
    expect(layoutProblems(base, prev)).toEqual([]);
    expect(layoutProblems(base, next)).toEqual([]);
  });

  it("an item emptied by moves disappears; its draft is trashed on save", () => {
    const base = L();
    const next = movePhotos(base, ["c1", "c2"], "B");
    expect(next.items.map((i) => i.key)).toEqual(["A", "B"]);
    const plan = regroupPlan(base, next);
    expect(plan.trash).toEqual(["C"]);
    expect(plan.update).toEqual([{ draftId: "B", photos: ["b1", "b2", "b3", "b4", "c1", "c2"], reread: true }]);
  });

  it("split makes a new item after the source; both are re-read / created", () => {
    const base = L();
    const next = splitAt(base, "b3");
    expect(next.items.map((i) => i.photos)).toEqual([["a1", "a2", "a3"], ["b1", "b2"], ["b3", "b4"], ["c1", "c2"]]);
    expect(next.items[2]).toMatchObject({ draftId: null, fromDraftId: "B" });
    const plan = regroupPlan(base, next);
    expect(plan.create).toEqual([{ key: next.items[2].key, fromDraftId: "B", photos: ["b3", "b4"] }]);
    expect(plan.update).toEqual([{ draftId: "B", photos: ["b1", "b2"], reread: true }]);
    expect(splitAt(base, "b1")).toBe(base); // first photo: nothing to split
  });

  it("new item from picked photos anywhere in an item", () => {
    const next = newItemFrom(L(), ["a2"]);
    expect(next.items.map((i) => i.photos)).toEqual([["a1", "a3"], ["a2"], ["b1", "b2", "b3", "b4"], ["c1", "c2"]]);
  });

  it("join puts the next item's photos after this one's", () => {
    const base = L();
    const next = joinWithNext(base, "A");
    expect(next.items.map((i) => i.key)).toEqual(["A", "C"]);
    expect(next.items[0].photos).toEqual(["a1", "a2", "a3", "b1", "b2", "b3", "b4"]);
    expect(regroupPlan(base, next).trash).toEqual(["B"]);
  });

  it("cover change and removal keep the text (no re-read)", () => {
    const base = L();
    const covered = makeCover(base, "a3");
    expect(covered.items[0].photos).toEqual(["a3", "a1", "a2"]);
    expect(regroupPlan(base, covered).update).toEqual([{ draftId: "A", photos: ["a3", "a1", "a2"], reread: false }]);
    const removed = removePhotos(base, ["a2"]);
    expect(removed.removed).toEqual(["a2"]);
    expect(layoutProblems(base, removed)).toEqual([]);
    expect(regroupPlan(base, removed).update).toEqual([{ draftId: "A", photos: ["a1", "a3"], reread: false }]);
    const back = restorePhoto(removed, "a2", "A");
    expect(back.removed).toEqual([]);
    expect(back.items[0].photos).toEqual(["a1", "a3", "a2"]);
  });

  it("unchanged items are listed as confirmed, and nothing changed means no plan", () => {
    const base = L();
    const plan = regroupPlan(base, base);
    expect(plan).toEqual({ update: [], create: [], trash: [], confirm: ["A", "B", "C"] });
    expect(layoutChanged(base, base)).toBe(false);
    expect(layoutChanged(base, makeCover(base, "a2"))).toBe(true);
  });
});

describe("locked items (listed / scheduled / lot)", () => {
  const locked = (): PhotoLayout => {
    const l = L();
    l.items[1] = { ...l.items[1], locked: "listed" };
    return l;
  };
  it("no photo moves in or out, no join, no split, no removal", () => {
    const base = locked();
    expect(movePhotos(base, ["a1"], "B")).toBe(base);
    expect(moveToNeighbour(base, ["b1"], "prev")).toBe(base);
    expect(moveToNeighbour(base, ["a1"], "next")).toBe(base);
    expect(joinWithNext(base, "A")).toBe(base);
    expect(joinWithNext(base, "B")).toBe(base);
    expect(splitAt(base, "b2")).toBe(base);
    expect(removePhotos(base, ["b1"])).toBe(base);
    expect(makeCover(base, "b2")).toBe(base);
  });
  it("a layout that changed a locked item is refused", () => {
    const base = locked();
    const bad: PhotoLayout = { ...base, items: base.items.map((it) => (it.key === "B" ? { ...it, photos: ["b2", "b1", "b3", "b4"] } : it)) };
    expect(layoutProblems(base, bad).map((p) => p.message)).toContain("A listed item can't change.");
  });
});

describe("every photo accounted for", () => {
  it("refuses lost, doubled or foreign photos", () => {
    const base = L();
    const lost: PhotoLayout = { ...base, items: base.items.map((it) => (it.key === "A" ? { ...it, photos: ["a1", "a2"] } : it)) };
    expect(layoutProblems(base, lost).some((p) => /missing/.test(p.message))).toBe(true);
    const doubled: PhotoLayout = { ...base, items: base.items.map((it) => (it.key === "A" ? { ...it, photos: [...it.photos, "b1"] } : it)) };
    expect(layoutProblems(base, doubled).some((p) => /two places/.test(p.message))).toBe(true);
    const foreign: PhotoLayout = { ...base, items: base.items.map((it) => (it.key === "A" ? { ...it, photos: [...it.photos, "zz"] } : it)) };
    expect(layoutProblems(base, foreign).some((p) => /outside/.test(p.message))).toBe(true);
  });
  it("refuses an item over eBay's 24-photo limit", () => {
    const many = Array.from({ length: MAX_ITEM_PHOTOS }, (_, i) => `x${i}`);
    const base: PhotoLayout = { items: [{ key: "X", draftId: "X", fromDraftId: null, photos: many, locked: null }, { key: "Y", draftId: "Y", fromDraftId: null, photos: ["y1"], locked: null }], removed: [] };
    expect(layoutProblems(base, base)).toEqual([]);
    const over = joinWithNext(base, "X");
    expect(layoutProblems(base, over)[0].message).toMatch(/25 photos/);
  });
  it("refuses the same draft twice and a new item with no source", () => {
    const base = L();
    const twice: PhotoLayout = { ...base, items: [...base.items.slice(0, 2), { ...base.items[2], draftId: "A" }] };
    expect(layoutProblems(base, twice).some((p) => /twice/.test(p.message))).toBe(true);
    const orphan: PhotoLayout = { ...base, items: [...base.items.slice(0, 2), { ...base.items[2], draftId: null, fromDraftId: null }] };
    expect(layoutProblems(base, orphan).some((p) => /nothing to copy/.test(p.message))).toBe(true);
  });
});
