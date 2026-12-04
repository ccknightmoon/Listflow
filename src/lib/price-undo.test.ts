import { describe, it, expect } from "vitest";
import { buildPriceChangeRecord, isUndoable, planUndo, parsePriceChangeRecord, UNDO_WINDOW_DAYS } from "./price-undo";

const ID = "6f1d2c3b-1111-4222-8333-944455556666";
const NOW = new Date("2026-12-04T12:00:00Z");

describe("undo last price change", () => {
  const rec = buildPriceChangeRecord(ID, [
    { id: "110000000001", title: "A", from: 40, to: 36 },
    { id: "110000000002", title: "B", from: 100, to: 90 },
    { id: "110000000003", title: "skipped", from: 10, to: null },
  ], new Map([["110000000001", "d-1"]]), NOW)!;

  it("keeps only changed listings, with their old price and draft", () => {
    expect(rec.items).toEqual([
      { listingId: "110000000001", draftId: "d-1", title: "A", from: 40, to: 36 },
      { listingId: "110000000002", draftId: null, title: "B", from: 100, to: 90 },
    ]);
    expect(buildPriceChangeRecord(ID, [{ id: "1", title: "x", from: 5, to: null }], new Map(), NOW)).toBeNull();
  });
  it("undoable for 7 days, once", () => {
    expect(UNDO_WINDOW_DAYS).toBe(7);
    expect(isUndoable(rec, NOW.getTime() + 6.9 * 86_400_000)).toBe(true);
    expect(isUndoable(rec, NOW.getTime() + 7 * 86_400_000)).toBe(false);
    expect(isUndoable({ ...rec, undoneAt: NOW.toISOString() }, NOW.getTime())).toBe(false);
    expect(isUndoable(null)).toBe(false);
  });
  it("restores only listings still at the lowered price", () => {
    const r = planUndo(rec, new Map<string, number | null>([["110000000001", 36], ["110000000002", 95]]));
    expect(r.restore.map((i) => i.listingId)).toEqual(["110000000001"]);
    expect(r.skipped).toBe(1);
    expect(planUndo(rec, new Map()).restore).toEqual([]); // sold / ended
  });
  it("rejects malformed records", () => {
    expect(parsePriceChangeRecord(JSON.parse(JSON.stringify(rec)))).toEqual({ ...rec, undoneAt: null });
    expect(parsePriceChangeRecord({ ...rec, id: "x" })).toBeNull();
    expect(parsePriceChangeRecord({ ...rec, items: [] })).toBeNull();
    expect(parsePriceChangeRecord({ ...rec, items: [{ listingId: "abc", from: 1, to: 1 }] })).toBeNull();
    expect(parsePriceChangeRecord({ ...rec, items: [{ listingId: "110000000001", from: -1, to: 1 }] })).toBeNull();
  });
});
