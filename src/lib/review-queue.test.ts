import { describe, it, expect } from "vitest";
import { reviewItemsFromJobs, draftIdsToList, nextUndecided, swipeDecision, needsPrice, parsePriceInput, willList, shouldOpenReview, stableOrder, type ReviewItem } from "@/lib/review-queue";
import type { JobRow } from "@/lib/jobs/client";

const job = (over: Partial<JobRow>): JobRow => ({
  id: over.id ?? Math.random().toString(36), batch_id: "b", item_key: "0001", kind: "analyze", status: "done",
  attempts: 1, max_attempts: 3, result: null, draft_id: null, error: null, created_at: "", updated_at: "", ...over,
});

describe("reviewItemsFromJobs", () => {
  it("keeps finished, unlisted drafts in item order", () => {
    const jobs = [
      job({ item_key: "0002", draft_id: "d2", result: { title: "B", ready: false, reasons: ["Set a price"] } }),
      job({ item_key: "0001", draft_id: "d1", result: { title: "A", ready: true, price: 20, thumbnail: "t" } }),
      job({ item_key: "0003", status: "running" }),
      job({ item_key: "0004", draft_id: "d4", result: { title: "D", ready: true } }),
      job({ kind: "publish", item_key: "d4", status: "queued" }),
    ];
    const items = reviewItemsFromJobs(jobs);
    expect(items.map((i) => i.draftId)).toEqual(["d1", "d2"]);
    expect(items[0]).toMatchObject({ title: "A", price: 20, ready: true, thumbnail: "t" });
    expect(items[1].reasons).toEqual(["Set a price"]);
  });
});

describe("decisions", () => {
  const items: ReviewItem[] = [
    { draftId: "a", title: "", thumbnail: null, price: 10, ready: true, reasons: [] },
    { draftId: "b", title: "", thumbnail: null, price: null, ready: false, reasons: ["Set a price"] },
    { draftId: "c", title: "", thumbnail: null, price: 5, ready: true, reasons: [] },
  ];
  it("lists Ready items unless held, plus approved ones", () => {
    expect(draftIdsToList(items, {})).toEqual(["a", "c"]);
    expect(draftIdsToList(items, { b: "approve", c: "hold" })).toEqual(["a", "b"]);
    expect(willList(items[1], {})).toBe(false);
  });
  it("finds the next undecided card", () => {
    expect(nextUndecided(items, { a: "approve" })).toBe(1);
    expect(nextUndecided(items, { a: "approve", b: "hold", c: "hold" })).toBe(-1);
    expect(nextUndecided(items, {}, 2)).toBe(2);
  });
});

describe("swipeDecision", () => {
  it("needs a clear sideways drag", () => {
    expect(swipeDecision(150, 10, 400)).toBe("approve");
    expect(swipeDecision(-150, 10, 400)).toBe("hold");
    expect(swipeDecision(50, 0, 400)).toBeNull();
    expect(swipeDecision(150, 140, 400)).toBeNull();
  });
});

describe("price helpers", () => {
  it("flags missing prices and parses input", () => {
    expect(needsPrice({ draftId: "x", title: "", thumbnail: null, price: null, ready: false, reasons: [] })).toBe(true);
    expect(needsPrice({ draftId: "x", title: "", thumbnail: null, price: 12, ready: true, reasons: [] })).toBe(false);
    expect(parsePriceInput("$24.999")).toBe(25);
    expect(parsePriceInput("0")).toBeNull();
    expect(parsePriceInput("abc")).toBeNull();
  });
});

describe("stableOrder (queue keeps its place)", () => {
  const it_ = (id: string) => ({ draftId: id, title: id, thumbnail: null, price: 10, ready: true, reasons: [] });
  it("adds late finishers at the end and keeps the rest in place", async () => {
    const { stableOrder } = await import("./review-queue");
    const prev = ["b", "c"];
    expect(stableOrder(prev, [it_("a"), it_("b"), it_("c")])).toEqual(["b", "c", "a"]);
    expect(stableOrder(prev, [it_("b"), it_("c")])).toBe(prev); // unchanged = same array
    expect(stableOrder(prev, [it_("c")])).toEqual(["c"]);
  });
});

describe("one review screen (Dec 23)", () => {
  const it2 = (id: string) => ({ draftId: id, title: id, thumbnail: null, price: 20, ready: true, reasons: [] });
  const base = { opened: false, usingList: false, busy: false, needsNumbers: false, items: [it2("a")], decisions: {}, firstDraftId: "a", pending: 5 };
  it("late items join in the batch's order after the card on screen, which never moves", () => {
    expect(stableOrder(["b", "d"], ["a", "b", "c", "d"].map(it2), "b")).toEqual(["b", "a", "c", "d"]);
    const prev = ["b", "a", "c", "d"];
    expect(stableOrder(prev, ["a", "b", "c", "d"].map(it2), "b")).toBe(prev);
    expect(stableOrder(prev, ["a", "b", "d"].map(it2), "a")).toEqual(["b", "a", "d"]);
  });
  it("opens once, with the first item; a slow first item doesn't hold it up for long", () => {
    expect(shouldOpenReview(base)).toBe(true);
    expect(shouldOpenReview({ ...base, items: [it2("c")] })).toBe(false);
    expect(shouldOpenReview({ ...base, items: ["c", "d", "e"].map(it2) })).toBe(true);
    expect(shouldOpenReview({ ...base, items: [it2("c")], pending: 0 })).toBe(true);
  });
  it("never over the seller's work, without SKU numbers, or with nothing left to decide", () => {
    for (const x of [{ opened: true }, { usingList: true }, { busy: true }, { needsNumbers: true }, { items: [] }, { decisions: { a: "hold" as const } }]) {
      expect(shouldOpenReview({ ...base, ...x })).toBe(false);
    }
  });
});
