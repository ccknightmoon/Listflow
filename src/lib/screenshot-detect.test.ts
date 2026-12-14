import { describe, expect, it } from "vitest";
import { isScreenshotFile, matchesScreen, pngSize } from "./screenshot-detect";

function pngHead(w: number, h: number) {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return b;
}
const iphone = { width: 440, height: 956, dpr: 3 }; // 1320 x 2868

describe("screenshots picked by mistake are spotted from the file header", () => {
  it("reads PNG size", () => {
    expect(pngSize(pngHead(1320, 2868))).toEqual({ width: 1320, height: 2868 });
    expect(pngSize(new Uint8Array(24))).toBeNull();
  });
  it("matches the screen either way round", () => {
    expect(matchesScreen({ width: 1320, height: 2868 }, iphone)).toBe(true);
    expect(matchesScreen({ width: 2868, height: 1320 }, iphone)).toBe(true);
    expect(matchesScreen({ width: 1200, height: 1600 }, iphone)).toBe(false);
  });
  it("a screen-size PNG is a screenshot; a JPEG or other PNG is not", async () => {
    expect(await isScreenshotFile(new Blob([pngHead(1320, 2868)]), iphone)).toBe(true);
    expect(await isScreenshotFile(new Blob([pngHead(1000, 1000)]), iphone)).toBe(false);
    expect(await isScreenshotFile(new Blob([new Uint8Array([0xff, 0xd8, 0xff, ...new Array(30).fill(0)])]), iphone)).toBe(false);
  });
});
