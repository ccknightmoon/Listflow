import { describe, expect, it } from "vitest";
import { makeCover, moveTo, moveWithin, newItemFrom, pickRange, pickRest, putBack, skuMaps, splitBefore, takeOff, type ReviewLayout } from "./review-select";

const L = (groups: number[][], skus: Array<string | undefined>, takenOff: number[] = []): ReviewLayout => ({ groups, skus, takenOff });
const allPhotos = (l: ReviewLayout) => [...l.groups.flat(), ...l.takenOff].sort((a, b) => a - b);

describe("review select", () => {
  // Sel's item 9: a black tee (10-14) then Columbia shorts (15-19); SKU card after the shorts.
  const item9 = L([[1, 2], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19], [20]], ["1794", "1795", "1796"]);

  it("new item from the shorts (card side) takes the SKU; the tee is left without one", () => {
    const out = newItemFrom(item9, 1, [15, 16, 17, 18, 19], "last");
    expect(out.groups).toEqual([[1, 2], [10, 11, 12, 13, 14], [15, 16, 17, 18, 19], [20]]);
    expect(out.skus).toEqual(["1794", undefined, "1795", "1796"]);
    expect(allPhotos(out)).toEqual(allPhotos(item9));
  });

  it("new item from the tee goes BEFORE (it holds the first photo) and has no SKU", () => {
    const out = newItemFrom(item9, 1, [12, 10, 11, 13, 14], "last");
    expect(out.groups).toEqual([[1, 2], [10, 11, 12, 13, 14], [15, 16, 17, 18, 19], [20]]);
    expect(out.skus).toEqual(["1794", undefined, "1795", "1796"]);
  });

  it("card first: the SKU stays with the first photo", () => {
    const out = newItemFrom(item9, 1, [15, 16, 17, 18, 19], "first");
    expect(out.skus).toEqual(["1794", "1795", undefined, "1796"]);
  });

  it("picking the whole item or nothing changes nothing", () => {
    expect(newItemFrom(item9, 1, item9.groups[1], "last")).toBe(item9);
    expect(newItemFrom(item9, 1, [], "last")).toBe(item9);
  });

  it("picks from the middle keep item order, not tap order", () => {
    const out = newItemFrom(item9, 1, [13, 11], "last");
    expect(out.groups[2]).toEqual([11, 13]);
    expect(out.groups[1]).toEqual([10, 12, 14, 15, 16, 17, 18, 19]);
    expect(out.skus[1]).toBe("1795");
    expect(out.skus[2]).toBeUndefined();
  });

  it("split before a photo = new item of the tail", () => {
    const out = splitBefore(item9, 1, 15, "last");
    expect(out.groups[2]).toEqual([15, 16, 17, 18, 19]);
    expect(splitBefore(item9, 1, 10, "last")).toBe(item9);
  });

  it("move to a later item goes to its start, earlier to its end", () => {
    const later = moveTo(item9, 1, [18, 19], 2);
    expect(later.groups[2]).toEqual([18, 19, 20]);
    const earlier = moveTo(item9, 1, [10], 0);
    expect(earlier.groups[0]).toEqual([1, 2, 10]);
    expect(earlier.skus).toEqual(item9.skus);
  });

  it("moving every photo drops the empty item; SKU follows only into an item without one", () => {
    const a = moveTo(L([[1], [2, 3]], ["5", undefined]), 1, [2, 3], 0);
    expect(a).toEqual(L([[1, 2, 3]], ["5"]));
    const b = moveTo(L([[1], [2, 3]], [undefined, "7"]), 1, [2, 3], 0);
    expect(b).toEqual(L([[1, 2, 3]], ["7"]));
  });

  it("make cover puts the photo first", () => {
    expect(makeCover(item9, 1, 15).groups[1][0]).toBe(15);
    expect(makeCover(item9, 1, 10)).toBe(item9);
  });

  it("take off and put back never lose a photo", () => {
    const off = takeOff(item9, 0, [1, 2]);
    expect(off.groups.length).toBe(2);
    expect(off.skus).toEqual(["1795", "1796"]);
    expect(off.takenOff).toEqual([1, 2]);
    expect(allPhotos(off)).toEqual(allPhotos(item9));
    const back = putBack(off, 2);
    expect(back.groups[0]).toEqual([2, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const back1 = putBack(back, 1);
    expect(back1.groups[0].slice(0, 2)).toEqual([1, 2]);
    expect(back1.takenOff).toEqual([]);
    const mid = putBack(takeOff(item9, 1, [12]), 12);
    expect(mid.groups[1]).toEqual(item9.groups[1]);
  });

  it("put back with no items left makes its own item", () => {
    expect(putBack(L([], [], [4]), 4)).toEqual(L([[4]], [undefined]));
  });

  it("ranges and pick rest", () => {
    expect(pickRange([5, 6, 7, 8], 8, 6)).toEqual([6, 7, 8]);
    expect(pickRange([5, 6], 5, 9)).toEqual([]);
    expect(pickRest([5, 6, 7, 8], [7])).toEqual([7, 8]);
    expect(pickRest([5, 6], [])).toEqual([]);
  });

  it("sku maps never put one SKU on two items", () => {
    const out = newItemFrom(item9, 1, [15, 16, 17, 18, 19], "last");
    const { customSkus, skuByPhoto } = skuMaps(out);
    expect(customSkus).toEqual({ 0: "1794", 2: "1795", 3: "1796" });
    expect(skuByPhoto[10]).toBeUndefined();
    expect(skuByPhoto[19]).toBe("1795");
  });

  it("move earlier / later keeps the picks' order and stops at the edge", () => {
    const l = L([[1, 2, 3, 4, 5]], ["9"]);
    expect(moveWithin(l, 0, [3, 4], "earlier").groups[0]).toEqual([1, 3, 4, 2, 5]);
    expect(moveWithin(l, 0, [2, 4], "later").groups[0]).toEqual([1, 3, 2, 5, 4]);
    expect(moveWithin(l, 0, [1], "earlier")).toBe(l);
    expect(moveWithin(l, 0, [5], "later")).toBe(l);
    expect(moveWithin(l, 0, [8], "later")).toBe(l);
  });
});
