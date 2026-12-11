import { describe, expect, it } from "vitest";
import { checkSplit, fixSkuSequence, learnedThresholds, recordGroupFeedback, suspectText, HUGE_ITEM_PHOTOS } from "./split-check";

// Times (ms) for a batch shot like Sel's: ~8 s between photos, 2 min between items.
function shoot(items: number[], innerMs = 8_000, betweenMs = 120_000): number[] {
  const t: number[] = [];
  let now = 0;
  items.forEach((n, k) => {
    if (k) now += betweenMs;
    for (let i = 0; i < n; i++) { if (i) now += innerMs; t.push(now); }
  });
  return t;
}
const groupsOf = (sizes: number[]) => { let i = 0; return sizes.map((n) => Array.from({ length: n }, () => i++)); };

describe("fixSkuSequence", () => {
  it("fixes a misread number between its neighbours (Dec 11: 1955 -> 1755, 157 -> 1757)", () => {
    const r = fixSkuSequence(["1754", "1955", "1756", "157", "1758"]);
    expect(r.codes).toEqual(["1754", "1755", "1756", "1757", "1758"]);
    expect(r.fixed).toEqual([{ group: 1, from: "1955", to: "1755" }, { group: 3, from: "157", to: "1757" }]);
  });
  it("leaves real gaps, non-numbers and duplicates alone", () => {
    expect(fixSkuSequence(["10", "13", "14"]).fixed).toEqual([]);
    expect(fixSkuSequence(["A1", "x", "A3"]).fixed).toEqual([]);
    expect(fixSkuSequence(["10", "11", "12"]).fixed).toEqual([]);
    expect(fixSkuSequence(["10", undefined, "12"]).codes).toEqual(["10", "11", "12"]);
  });
});

describe("checkSplit", () => {
  it("a clean batch has nothing to check", () => {
    const sizes = [7, 8, 16, 6];
    expect(checkSplit({ groups: groupsOf(sizes), times: shoot(sizes), codes: ["1", "2", "3", "4"], position: "last" })).toEqual([]);
  });
  it("a missed card shows as a long pause inside one item (Dec 11 jacket + cow tee)", () => {
    const t = shoot([10, 7, 8]); // three items shot...
    const groups = [[...Array(17).keys()], Array.from({ length: 8 }, (_, i) => 17 + i)]; // ...but the first card was missed
    const s = checkSplit({ groups, times: t, position: "last" });
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ kind: "pause_inside", group: 0, photos: [10], fix: { splitAt: 10 } });
    expect(s[0].before).toEqual([8, 9]);
    expect(s[0].after).toEqual([10, 11]);
  });
  it("photos on the wrong side of a card: the end of one item belongs to the next", () => {
    const t = shoot([6, 6]);
    const groups = [[0, 1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11]]; // cut one photo late
    const s = checkSplit({ groups, times: t, position: "last" });
    expect(s).toEqual([expect.objectContaining({ kind: "cut_off", group: 0, photos: [6], fix: { move: { photos: [6], to: "next" } } })]);
    expect(suspectText(s[0])).toMatch(/last photo was taken after a pause.*Item 2/);
  });
  it("...and the start of one item that belongs to the one before", () => {
    const t = shoot([6, 6]);
    const groups = [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9, 10, 11]]; // cut one photo early
    const s = checkSplit({ groups, times: t, position: "last" });
    expect(s).toEqual([expect.objectContaining({ kind: "cut_off", group: 1, photos: [5], fix: { move: { photos: [5], to: "prev" } } })]);
  });
  it("skipped card number = a card may be missing (in the item the next card closes)", () => {
    const sizes = [6, 12, 6];
    const s = checkSplit({ groups: groupsOf(sizes), codes: ["101", "103", "104"], position: "last" });
    expect(s).toEqual([expect.objectContaining({ kind: "skipped_number", group: 1 })]);
    expect(checkSplit({ groups: groupsOf(sizes), codes: ["101", "103", "104"], position: "first" })[0].group).toBe(0);
  });
  it("huge items only past the cap; slow but steady shooting isn't flagged", () => {
    expect(checkSplit({ groups: groupsOf([HUGE_ITEM_PHOTOS + 1]) })).toEqual([expect.objectContaining({ kind: "huge" })]);
    const sizes = [8, 8];
    expect(checkSplit({ groups: groupsOf(sizes), times: shoot(sizes, 40_000, 300_000) })).toEqual([]);
  });
  it("no times = only the number and size checks", () => {
    expect(checkSplit({ groups: groupsOf([5, 5]), times: [null, null] })).toEqual([]);
  });
});

describe("learning from Sel's answers", () => {
  it("mostly 'It's fine' on pauses = only longer pauses are asked about; fixes keep it picky", () => {
    let st = recordGroupFeedback(null, "pause_inside", "fine");
    st = recordGroupFeedback(st, "pause_inside", "fine");
    expect(learnedThresholds(st).minLongPauseMs).toBe(60_000);
    st = recordGroupFeedback(st, "pause_inside", "fine");
    expect(learnedThresholds(st).minLongPauseMs).toBe(120_000);
    st = recordGroupFeedback(st, "pause_inside", "fixed");
    expect(learnedThresholds(st).minLongPauseMs).toBe(120_000);
    st = recordGroupFeedback(st, "pause_inside", "fixed");
    expect(learnedThresholds(st).minLongPauseMs).toBe(60_000);
    expect(recordGroupFeedback(st, "huge", "fine")).toEqual(st);
    expect(recordGroupFeedback(st, "cut_off", "nope")).toEqual(st);
  });
  it("a 90 s pause inside an item is flagged by default, not once learned", () => {
    const t = [0, 8_000, 98_000, 106_000];
    const groups = [[0, 1, 2, 3]];
    expect(checkSplit({ groups, times: t })).toHaveLength(1);
    expect(checkSplit({ groups, times: t, learn: { pauseOk: 5, pauseFixed: 0, cutOk: 0, cutFixed: 0 } })).toHaveLength(0);
  });
});
