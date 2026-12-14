import { describe, expect, it } from "vitest";
import { joinLookAnswers, lookChunkKey, lookChunks, retryableLookError, type LookAnswer } from "./look-split";
import { parseLookAnswer } from "./group-photos-core";

const ans = (starts: number[], kinds: string[] = [], unsure: number[] = []): LookAnswer =>
  ({ starts, unsure, kinds: kinds as LookAnswer["kinds"] });

describe("lookChunks", () => {
  it("gives every part after the first the last 3 photos before it", () => {
    const idx = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(lookChunks(idx, 4, 3)).toEqual([
      { photos: [1, 2, 3, 4], context: 0 },
      { photos: [2, 3, 4, 5, 6, 7, 8], context: 3 },
    ]);
  });
  it("covers 86 photos in 8 parts of 12 new photos", () => {
    const idx = Array.from({ length: 86 }, (_, i) => 64 + i);
    const c = lookChunks(idx);
    expect(c.length).toBe(8);
    expect(c.flatMap((x) => x.photos.slice(x.context))).toEqual(idx);
  });
  it("keys the same part the same way", () => {
    const [a] = lookChunks([1, 2, 3], 12);
    expect(lookChunkKey(a)).toBe(lookChunkKey(lookChunks([1, 2, 3], 12)[0]));
  });
});

describe("joinLookAnswers", () => {
  const full = (n: number) => Array(n).fill("full");
  it("continues the item across parts unless the first new photo starts one", () => {
    const chunks = lookChunks([1, 2, 3, 4, 5, 6, 7, 8], 4, 3);
    // part 0: one jacket; part 1 (ctx 2,3,4): photo 5 same, photo 7 new
    const r = joinLookAnswers(chunks, [ans([0], full(4)), ans([0, 5], full(7))]);
    expect(r.items).toEqual([[1, 2, 3, 4, 5, 6], [7, 8]]);
  });
  it("starts a new item when the part's first new photo is a new garment", () => {
    const chunks = lookChunks([1, 2, 3, 4, 5, 6, 7], 4, 3);
    const r = joinLookAnswers(chunks, [ans([0], full(4)), ans([0, 3], full(6))]);
    expect(r.items).toEqual([[1, 2, 3, 4], [5, 6, 7]]);
  });
  it("lets an item start with a close-up", () => {
    const chunks = lookChunks([1, 2, 3, 4, 5, 6, 7, 8], 12);
    const kinds = ["full", "closeup", "full", "lining", "tag", "full", "full", "tape"];
    const r = joinLookAnswers(chunks, [ans([0, 3], kinds)]);
    expect(r.items).toEqual([[1, 2, 3], [4, 5, 6, 7, 8]]);
    expect(r.odd).toEqual([]);
  });
  it("flags items with too few photos or no full view, and unsure spots", () => {
    const chunks = lookChunks([1, 2, 3, 4, 5, 6, 7], 12);
    const kinds = ["full", "full", "full", "closeup", "closeup", "tag", "full"];
    const r = joinLookAnswers(chunks, [ans([0, 3, 6], kinds, [3])]);
    expect(r.items).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(r.odd).toEqual([{ item: 1, why: "no_full" }, { item: 2, why: "few" }]);
    expect(r.unsure).toEqual([4]);
  });
});

describe("parseLookAnswer", () => {
  it("treats a missing photo as the same garment but unsure", () => {
    const r = parseLookAnswer(
      [
        { index: 0, startsNewItem: false, sure: true, kind: "full" },
        { index: 2, startsNewItem: true, sure: true, kind: "lining" },
        { index: 9, startsNewItem: true, sure: true, kind: "full" },
      ],
      3
    );
    expect(r).toEqual({ starts: [0, 2], unsure: [1], kinds: ["full", "other", "lining"] });
  });
});

describe("retryableLookError", () => {
  it("retries signal, timeouts and server errors, not bad requests", () => {
    expect(retryableLookError({ network: true })).toBe(true);
    expect(retryableLookError({ name: "AbortError" })).toBe(true);
    expect(retryableLookError({ status: 503 })).toBe(true);
    expect(retryableLookError({ status: 429 })).toBe(true);
    expect(retryableLookError({ status: 400 })).toBe(false);
    expect(retryableLookError(new Error("x"))).toBe(false);
  });
});
