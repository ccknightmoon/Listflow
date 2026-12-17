import { describe, expect, it } from "vitest";
import { coverCropRect, parseCoverBox } from "./photo-enhance";

describe("parseCoverBox", () => {
  it("reads 0-1000 and 0-1 boxes", () => {
    expect(parseCoverBox([100, 50, 900, 950])).toEqual({ left: 0.1, top: 0.05, right: 0.9, bottom: 0.95 });
    expect(parseCoverBox([0.1, 0.2, 0.8, 0.9])).toEqual({ left: 0.1, top: 0.2, right: 0.8, bottom: 0.9 });
    expect(parseCoverBox({ left: 100, top: 100, right: 800, bottom: 900 })).toEqual({ left: 0.1, top: 0.1, right: 0.8, bottom: 0.9 });
  });
  it("refuses empty, odd or tiny boxes", () => {
    expect(parseCoverBox([])).toBeNull();
    expect(parseCoverBox(undefined)).toBeNull();
    expect(parseCoverBox([100, 100, 1200, 900])).toBeNull();
    expect(parseCoverBox([800, 100, 100, 900])).toBeNull();
    expect(parseCoverBox([400, 400, 500, 500])).toBeNull();
    expect(parseCoverBox(["a", 1, 2, 3])).toBeNull();
  });
});

describe("coverCropRect", () => {
  it("cuts wall and carpet off a portrait shot, toward a square", () => {
    // 1200x1600 photo, tee laid in the middle with floor showing all round.
    const r = coverCropRect({ left: 0.15, top: 0.2, right: 0.85, bottom: 0.75 }, 1200, 1600)!;
    expect(r).not.toBeNull();
    expect(r.w).toBe(r.h); // square
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y + r.h).toBeLessThanOrEqual(1600);
    // the whole garment box stays inside
    expect(r.x).toBeLessThanOrEqual(0.15 * 1200);
    expect(r.x + r.w).toBeGreaterThanOrEqual(0.85 * 1200);
    expect(r.y).toBeLessThanOrEqual(0.2 * 1600);
    expect(r.y + r.h).toBeGreaterThanOrEqual(0.75 * 1600);
  });
  it("stops at the photo edge when a square won't fit", () => {
    const r = coverCropRect({ left: 0.02, top: 0.1, right: 0.98, bottom: 0.6 }, 1200, 1600)!;
    expect(r.x).toBe(0);
    expect(r.w).toBe(1200);
    expect(r.h).toBe(1200);
  });
  it("leaves the photo alone when little would go", () => {
    expect(coverCropRect({ left: 0.01, top: 0.01, right: 0.99, bottom: 0.99 }, 1200, 1600)).toBeNull();
  });
  it("leaves the photo alone when the box keeps under half a side", () => {
    expect(coverCropRect({ left: 0.3, top: 0.3, right: 0.6, bottom: 0.6 }, 1600, 1600)).toBeNull();
  });
  it("leaves small photos alone", () => {
    expect(coverCropRect({ left: 0.15, top: 0.2, right: 0.85, bottom: 0.75 }, 600, 800)).toBeNull();
  });
});
