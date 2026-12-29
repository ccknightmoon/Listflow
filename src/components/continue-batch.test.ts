import { describe, it, expect } from "vitest";
import { unfinishedInSnapshot, unsortedPhotos } from "./ContinueBatchCard";

describe("Continue last batch (Home)", () => {
  it("counts items not listed and not failed, only for a batch past upload", () => {
    expect(unfinishedInSnapshot(null)).toBe(0);
    expect(unfinishedInSnapshot({ step: "upload", results: [{}] } as never)).toBe(0);
    expect(unfinishedInSnapshot({ step: "results", results: [{}, { error: "x" }, {}], listedUrls: { 2: "u" } } as never)).toBe(1);
    expect(unfinishedInSnapshot({ step: "review", results: [], groups: [[0], [1], [2]] } as never)).toBe(3);
  });
  it("photos added but not sorted yet count too (app closed mid-pick)", () => {
    expect(unsortedPhotos({ step: "upload", photos: [{}, {}] } as never)).toBe(2);
    expect(unsortedPhotos({ step: "results", photos: [{}] } as never)).toBe(0);
    expect(unsortedPhotos(null)).toBe(0);
  });
});
