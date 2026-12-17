import { describe, expect, it } from "vitest";
import { logoWarnings, looksInverted, otsu, toBlackWhite, trimWhite } from "./logo-bw";

/** w x h RGBA image filled by a function returning [r,g,b,a]. */
function img(w: number, h: number, f: (x: number, y: number) => [number, number, number, number]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4);
  return d;
}
const base = { style: "solid" as const, darkness: 0, removeBg: true, invert: false };

describe("toBlackWhite", () => {
  it("red ink on white -> black ink, white paper", () => {
    const d = img(10, 10, (x) => (x < 5 ? [200, 20, 20, 255] : [255, 255, 255, 255]));
    const r = toBlackWhite(d, 10, 10, base);
    expect(r.black[0]).toBe(1);
    expect(r.black[9]).toBe(0);
    expect(r.blackRatio).toBeCloseTo(0.5);
  });
  it("transparent is paper, not black", () => {
    const d = img(4, 4, () => [0, 0, 0, 0]);
    expect(toBlackWhite(d, 4, 4, base).blackRatio).toBe(0);
  });
  it("swap only flips the logo's own pixels (transparent stays paper)", () => {
    const d = img(4, 1, (x) => (x < 2 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    const r = toBlackWhite(d, 4, 1, { ...base, removeBg: false, invert: true });
    expect(Array.from(r.black)).toEqual([1, 1, 0, 0]);
  });
  it("darker catches light grey, lighter drops it", () => {
    const d = img(3, 1, (x) => (x === 0 ? [0, 0, 0, 255] : x === 1 ? [110, 110, 110, 255] : [255, 255, 255, 255]));
    expect(toBlackWhite(d, 3, 1, { ...base, removeBg: false, darkness: 50 }).black[1]).toBe(1);
    expect(toBlackWhite(d, 3, 1, { ...base, removeBg: false, darkness: -50 }).black[1]).toBe(0);
  });
  it("dots: mid grey comes out about half black", () => {
    const d = img(40, 40, () => [128, 128, 128, 255]);
    const r = toBlackWhite(d, 40, 40, { ...base, style: "dots", removeBg: false });
    expect(r.blackRatio).toBeGreaterThan(0.3);
    expect(r.blackRatio).toBeLessThan(0.7);
  });
  it("otsu splits two levels between them", () => {
    const t = otsu([30, 30, 30, 220, 220, 220]);
    expect(t).toBeGreaterThan(30);
    expect(t).toBeLessThanOrEqual(221);
  });
});

describe("trim + warnings", () => {
  it("trims blank edges", () => {
    const d = img(6, 6, (x, y) => (x >= 2 && x <= 3 && y >= 1 && y <= 4 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const t = trimWhite(toBlackWhite(d, 6, 6, base));
    expect([t.width, t.height]).toEqual([2, 4]);
  });
  it("warns on heavy black and on empty", () => {
    expect(logoWarnings({ black: new Uint8Array(4), width: 2, height: 2, blackRatio: 0.8 })[0]).toMatch(/Lots of black/);
    expect(logoWarnings({ black: new Uint8Array(0), width: 0, height: 0, blackRatio: 0 })[0]).toMatch(/Nothing would print/);
    expect(logoWarnings({ black: new Uint8Array(4), width: 2, height: 2, blackRatio: 0.1 }, 0.4)[0]).toMatch(/thin lines/);
  });
  it("spots white-on-black logos", () => {
    expect(looksInverted(img(4, 4, () => [10, 10, 10, 255]), 4, 4)).toBe(true);
    expect(looksInverted(img(4, 4, () => [250, 250, 250, 255]), 4, 4)).toBe(false);
  });
});
