import { describe, expect, it } from "vitest";
import { buildSkuGroups } from "@/lib/sku-markers";
import { missingCode, openTail, splitAtFoundMarker, strictSuspects } from "@/lib/strict-marker-grouping";

// Sel's Dec 13 batch shape: 7 items, each ends with a bag photo with the SKU on the bag.
const SIZES = [8, 10, 7, 9, 12, 11, 10]; // listing photos per item (74 total with 7 markers)
function batch() {
  const markers: Array<{ index: number; code: string }> = [];
  let i = 0;
  SIZES.forEach((n, k) => { i += n; markers.push({ index: i, code: String(1755 + k) }); i += 1; });
  return { total: i, markers };
}

describe("strict marker grouping", () => {
  it("cuts exactly at every marker, markers left out, SKUs from the bags", () => {
    const { total, markers } = batch();
    expect(total).toBe(74);
    const g = buildSkuGroups(markers, total, "last");
    expect(g.groups.map((x) => x.length)).toEqual(SIZES);
    expect(Object.values(g.skuByGroupIndex)).toEqual(["1755", "1756", "1757", "1758", "1759", "1760", "1761"]);
    for (const m of markers) expect(g.groups.flat()).not.toContain(m.index);
    expect(strictSuspects(g.groups, Object.values(g.skuByGroupIndex), "last")).toEqual([]);
  });

  it("a marker with an unreadable number still ends its item", () => {
    const { total, markers } = batch();
    markers[2] = { ...markers[2], code: "" };
    const g = buildSkuGroups(markers, total, "last");
    expect(g.groups.map((x) => x.length)).toEqual(SIZES);
    expect(g.skuByGroupIndex[2]).toBeUndefined();
  });

  it("a missed marker merges two items and is flagged, never split by guessing", () => {
    const { total, markers } = batch();
    const missed = markers.splice(3, 1)[0]; // bag of 1758 not seen
    const g = buildSkuGroups(markers, total, "last");
    expect(g.groups.length).toBe(6);
    const codes = g.groups.map((_, k) => g.skuByGroupIndex[k]);
    const s = strictSuspects(g.groups, codes, "last");
    expect(s.map((x) => [x.kind, x.group])).toEqual([["skipped_number", 3]]);
    expect(missingCode(codes, 3, "last")).toBe("1758");
    // Second look reads the missed bag: split exactly there.
    const fixed = splitAtFoundMarker(g.groups, codes, 3, [{ index: missed.index, code: "1758" }], { position: "last", expected: "1758" });
    expect(fixed!.groups.map((x) => x.length)).toEqual(SIZES);
    expect(fixed!.codes).toEqual(["1755", "1756", "1757", "1758", "1759", "1760", "1761"]);
    // A different number, or two markers, changes nothing.
    expect(splitAtFoundMarker(g.groups, codes, 3, [{ index: missed.index, code: "1785" }], { position: "last", expected: "1758" })).toBeNull();
    expect(splitAtFoundMarker(g.groups, codes, 3, [{ index: missed.index, code: "1758" }, { index: missed.index - 2, code: "1758" }], { position: "last", expected: "1758" })).toBeNull();
  });

  it("a missed first marker (no number gap) is flagged by size", () => {
    const groups = [[0, 1, 2, 3, 4, 5, 6, 7], [9, 10, 11, 12], [14, 15, 16, 17]];
    expect(strictSuspects(groups, ["2001", "2002", "2003"], "last").map((x) => [x.kind, x.group])).toEqual([["huge", 0]]);
    expect(strictSuspects([[0, 1, 2, 3, 4], [6, 7, 8, 9], [11, 12, 13, 14]], ["1", "2", "3"], "last")).toEqual([]);
  });

  it("pauses never matter: only markers decide", () => {
    const { total, markers } = batch();
    const g = buildSkuGroups(markers, total, "last");
    // strictSuspects takes no times at all.
    expect(strictSuspects(g.groups, g.groups.map((_, k) => g.skuByGroupIndex[k]), "last")).toEqual([]);
  });

  it("photos after the last marker are an open item", () => {
    const { total, markers } = batch();
    const g = buildSkuGroups(markers, total + 3, "last");
    const codes = g.groups.map((_, k) => g.skuByGroupIndex[k]);
    expect(openTail(g.groups, codes, "last", markers[markers.length - 1].index)).toBe(3);
    const g2 = buildSkuGroups(markers, total, "last");
    expect(openTail(g2.groups, g2.groups.map((_, k) => g2.skuByGroupIndex[k]), "last", markers[markers.length - 1].index)).toBe(0);
  });

  it("huge item with one new readable marker splits; a reused number doesn't", () => {
    const groups = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]];
    expect(splitAtFoundMarker(groups, ["20"], 0, [{ index: 4, code: "19" }], { position: "last", expected: null })!.groups).toEqual([[0, 1, 2, 3], [5, 6, 7, 8, 9]]);
    expect(splitAtFoundMarker(groups, ["20"], 0, [{ index: 4, code: "20" }], { position: "last", expected: null })).toBeNull();
  });
});
