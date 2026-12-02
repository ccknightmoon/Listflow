import { describe, it, expect } from "vitest";
import { toneFor, tiltFor, cropFor, enhanceParams, isNoChange, coverStats, coverScore, pickCover, withCoverFirst, dHash, hammingHex, photoEnhanceEnabled } from "./photo-enhance";

const W = 120, H = 120;
function img(fn: (x: number, y: number) => number, w = W, h = H) {
  const a = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = fn(x, y);
  return a;
}
// A "shirt": dark rectangle on a light floor, optionally tilted.
function shirt(deg = 0, bg = 220, fg = 60) {
  const t = (deg * Math.PI) / 180, cx = W / 2, cy = H / 2;
  return img((x, y) => {
    const rx = Math.cos(t) * (x - cx) + Math.sin(t) * (y - cy);
    const ry = -Math.sin(t) * (x - cx) + Math.cos(t) * (y - cy);
    // anti-aliased edge (like a real photo), 1.5 px wide
    const d = Math.max(Math.abs(rx) - 30, Math.abs(ry) - 38);
    const a = Math.max(0, Math.min(1, 0.5 - d / 1.5));
    return bg + (fg - bg) * a;
  });
}

describe("auto photo fix", () => {
  it("leaves a good photo alone", () => {
    const good = img((x) => (x < W / 2 ? 10 : 250));
    expect(toneFor(good)).toBeNull();
    expect(tiltFor(good, W, H)).toBe(0);
  });
  it("brightens a dark, flat photo (bounded gain)", () => {
    const dark = img((x, y) => 20 + ((x + y) % 60));
    const t = toneFor(dark)!;
    expect(t.gain).toBeGreaterThan(1);
    expect(t.gain).toBeLessThanOrEqual(1.6);
    expect(20 * t.gain + t.offset).toBeGreaterThanOrEqual(0);
  });
  it("finds a clear tilt and levels it; ignores tiny tilts", () => {
    expect(tiltFor(shirt(5), W, H)).toBeCloseTo(-5, 0);
    expect(tiltFor(shirt(-4), W, H)).toBeCloseTo(4, 0);
    expect(tiltFor(shirt(0.4), W, H)).toBe(0);
  });
  it("noise has no clear tilt", () => {
    let s = 7;
    const noise = img(() => ((s = (s * 1103515245 + 12345) % 2147483648) % 256));
    expect(tiltFor(noise, W, H)).toBe(0);
  });
  it("trims a plain floor around the garment, keeping a margin", () => {
    const c = cropFor(shirt(), W, H)!;
    expect(c).not.toBeNull();
    expect(c.x).toBeGreaterThan(0.15);
    expect(c.w).toBeLessThan(0.7);
    expect(c.w).toBeGreaterThanOrEqual(0.55);
  });
  it("doesn't crop when the garment fills the frame", () => {
    expect(cropFor(img((x, y) => ((x * 7 + y * 3) % 200)), W, H)).toBeNull();
  });
  it("a well-shot photo = no change at all", () => {
    expect(isNoChange(enhanceParams(img((x) => (x < W / 2 ? 10 : 250)), W, H))).toBe(true);
  });
});

describe("cover photo", () => {
  it("a sharp, well-filled front shot scores higher than a blurry dark one", () => {
    const sharp = coverScore(coverStats(img((x, y) => ((x >> 2) + (y >> 2)) % 2 ? 40 : 230), W, H));
    const blurry = coverScore(coverStats(img(() => 30), W, H));
    expect(sharp).toBeGreaterThan(blurry);
  });
  it("keeps the seller's first photo unless it's clearly worse or a tag/tape shot", () => {
    expect(pickCover([0.7, 0.8, 0.5])).toBe(0);
    expect(pickCover([0.3, 0.8, 0.5])).toBe(1);
    expect(pickCover([0.9, 0.8], new Set([0]))).toBe(1);
    expect(pickCover([0.1, 0.2, 0.3, 0.4, 0.99])).toBe(3); // only the first 4 are candidates
    expect(pickCover([])).toBe(0);
  });
  it("withCoverFirst moves one photo to the front, keeping the others in order", () => {
    expect(withCoverFirst(["a", "b", "c", "d"], 2)).toEqual(["c", "a", "b", "d"]);
    expect(withCoverFirst(["a", "b"], 0)).toEqual(["a", "b"]);
  });
});

describe("perceptual hash", () => {
  const thumb = (f: (x: number, y: number) => number) => Array.from({ length: 72 }, (_, i) => f(i % 9, Math.floor(i / 9)));
  it("same picture = 0, slightly brighter = 0, different = far", () => {
    const a = dHash(thumb((x, y) => (x * 30 + y * 7) % 256));
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(hammingHex(a, dHash(thumb((x, y) => ((x * 30 + y * 7) % 256) + 10)))).toBe(0);
    expect(hammingHex(a, dHash(thumb((x, y) => 255 - ((x * 30 + y * 7) % 256))))).toBeGreaterThan(10);
    expect(hammingHex(a, "nothex")).toBe(64);
  });
});

describe("setting", () => {
  it("ON unless switched off", () => {
    expect(photoEnhanceEnabled(null)).toBe(true);
    expect(photoEnhanceEnabled({})).toBe(true);
    expect(photoEnhanceEnabled({ enabled: false })).toBe(false);
  });
});

import { photoExtrasError, photoOriginalsValue } from "./draft-row";
describe("draft photo extras", () => {
  it("validates hash + originals", () => {
    expect(photoExtrasError("0123456789abcdef", { "https://a/x.jpg": "https://a/y.jpg" })).toBeNull();
    expect(photoExtrasError("XYZ", null)).toMatch(/16 hex/);
    expect(photoExtrasError(undefined, { "javascript:x": "https://a" })).toMatch(/photo URLs/);
    expect(photoOriginalsValue({})).toBeNull();
  });
  it("accepts private draft photo links (/api/photos/<user>/...), which aren't https", () => {
    const u = "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61";
    expect(photoExtrasError(undefined, { [`/api/photos/${u}/fixed.jpg`]: `/api/photos/${u}/orig.jpg` })).toBeNull();
    expect(photoExtrasError(undefined, { "/api/photos/../x.jpg": "https://a" })).toMatch(/photo URLs/);
  });
});
