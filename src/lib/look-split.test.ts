import { describe, expect, it } from "vitest";
import { joinLookChunks, lookChunks } from "./look-split";

describe("lookChunks", () => {
  it("adds the previous photo as context to every chunk after the first", () => {
    const c = lookChunks([10, 11, 12, 13, 14, 15, 16], 3);
    expect(c).toEqual([
      { photos: [10, 11, 12], context: false },
      { photos: [12, 13, 14, 15], context: true },
      { photos: [15, 16], context: true },
    ]);
  });
  it("covers 106 photos in 8 chunks of 14", () => {
    const idx = Array.from({ length: 106 }, (_, i) => 44 + i);
    const c = lookChunks(idx, 14);
    expect(c.length).toBe(8);
    expect(new Set(c.flatMap((x) => x.photos))).toEqual(new Set(idx));
  });
});

describe("joinLookChunks", () => {
  it("continues an item across chunks through the context photo", () => {
    const chunks = lookChunks([1, 2, 3, 4, 5, 6], 3);
    // chunk 0: [1,2,3] -> {1,2} {3}; chunk 1: [3,4,5,6] -> {3,4} {5,6}
    const items = joinLookChunks(chunks, [[[0, 1], [2]], [[0, 1], [2, 3]]]);
    expect(items).toEqual([[1, 2], [3, 4], [5, 6]]);
  });
  it("starts a new item when the chunk's first photo isn't with the context", () => {
    const chunks = lookChunks([1, 2, 3, 4], 2);
    const items = joinLookChunks(chunks, [[[0, 1]], [[0], [1, 2]]]);
    expect(items).toEqual([[1, 2], [3, 4]]);
  });
  it("keeps photos the AI left out with the photo before them", () => {
    const chunks = lookChunks([1, 2, 3, 4], 4);
    const items = joinLookChunks(chunks, [[[0], [2]]]);
    expect(items).toEqual([[1, 2], [3, 4]]);
  });
  it("returns one item when the AI says everything is one item", () => {
    const chunks = lookChunks([1, 2, 3, 4, 5], 2);
    const items = joinLookChunks(chunks, [[[0, 1]], [[0, 1, 2]], [[0, 1, 2]]]);
    expect(items).toEqual([[1, 2, 3, 4, 5]]);
  });
  it("ignores bad positions and a missing answer", () => {
    const chunks = lookChunks([1, 2, 3], 3);
    expect(joinLookChunks(chunks, [[[0, 7, -1], [1, 2]]])).toEqual([[1], [2, 3]]);
    expect(joinLookChunks(chunks, [])).toEqual([[1, 2, 3]]);
  });
});
