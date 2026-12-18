import { describe, expect, it } from "vitest";
import { makeMainPhoto, moveInside, removePicked, togglePick } from "./card-photo-select";

describe("card photo select", () => {
  it("moves picks one place and stops at the edge", () => {
    expect(moveInside([1, 2, 3, 4], [3], "earlier")).toEqual([1, 3, 2, 4]);
    expect(moveInside([1, 2, 3, 4], [2, 4], "earlier")).toEqual([2, 1, 4, 3]);
    expect(moveInside([1, 2, 3, 4], [1], "earlier")).toEqual([1, 2, 3, 4]);
    expect(moveInside([1, 2, 3, 4], [1, 2], "later")).toEqual([3, 1, 2, 4]);
    expect(moveInside([1, 2, 3, 4], [4], "later")).toEqual([1, 2, 3, 4]);
  });
  it("makes a main photo", () => {
    expect(makeMainPhoto([1, 2, 3], 3)).toEqual([3, 1, 2]);
    expect(makeMainPhoto([1, 2, 3], 9)).toEqual([1, 2, 3]);
  });
  it("never empties the item", () => {
    expect(removePicked([1, 2, 3], [2])).toEqual([1, 3]);
    expect(removePicked([1, 2], [1, 2])).toBeNull();
  });
  it("keeps picks in item order", () => {
    expect(togglePick([5, 6, 7], [7], 5)).toEqual([5, 7]);
    expect(togglePick([5, 6, 7], [5, 7], 5)).toEqual([7]);
  });
});
