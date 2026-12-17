import { describe, expect, it } from "vitest";
import { centeredSquare, dragFrame, isWholePhoto, startFrame, turnedSize } from "./crop-frame";

describe("crop frame", () => {
  it("starts square in the middle, or the whole photo for Free", () => {
    expect(centeredSquare(1200, 1600)).toEqual({ x: 0, y: 200, w: 1200, h: 1200 });
    expect(startFrame("free", 1200, 1600)).toEqual({ x: 0, y: 0, w: 1200, h: 1600 });
    expect(startFrame("fit", 1200, 1600, null)).toEqual({ x: 0, y: 200, w: 1200, h: 1200 });
  });
  it("Fit item uses the AI box", () => {
    const r = startFrame("fit", 1200, 1600, { left: 0.15, top: 0.2, right: 0.85, bottom: 0.75 });
    expect(r.w).toBe(r.h);
    expect(r.x).toBeLessThanOrEqual(180);
    expect(r.y + r.h).toBeGreaterThanOrEqual(1200);
  });
  it("Fit item still shows a box the auto rule would skip", () => {
    const r = startFrame("fit", 1200, 1600, { left: 0.01, top: 0.01, right: 0.99, bottom: 0.99 });
    expect(r.x).toBe(0);
    expect(r.w).toBeGreaterThan(1100);
  });
  it("moves inside the photo", () => {
    const s = { x: 100, y: 100, w: 500, h: 500 };
    expect(dragFrame(s, "move", -300, 5000, 1200, 1600, true)).toEqual({ x: 0, y: 1100, w: 500, h: 500 });
  });
  it("corner resize keeps the far corner and the square", () => {
    const s = { x: 100, y: 100, w: 500, h: 500 };
    const r = dragFrame(s, "nw", -50, -20, 1200, 1600, true);
    expect(r.x + r.w).toBe(600);
    expect(r.y + r.h).toBe(600);
    expect(r.w).toBe(r.h);
    expect(r.w).toBe(550);
  });
  it("free resize, never below the smallest frame or past the edge", () => {
    const s = { x: 100, y: 100, w: 500, h: 500 };
    expect(dragFrame(s, "se", 2000, -1000, 1200, 1600, false)).toEqual({ x: 100, y: 100, w: 1100, h: 240 });
    const sq = dragFrame(s, "se", 2000, 2000, 1200, 1600, true);
    expect(sq).toEqual({ x: 100, y: 100, w: 1100, h: 1100 });
  });
  it("quarter turns swap the sides; whole-photo check", () => {
    expect(turnedSize(1200, 1600, 1)).toEqual({ w: 1600, h: 1200 });
    expect(turnedSize(1200, 1600, 2)).toEqual({ w: 1200, h: 1600 });
    expect(isWholePhoto({ x: 0, y: 0, w: 1200, h: 1600 }, 1200, 1600)).toBe(true);
    expect(isWholePhoto({ x: 0, y: 10, w: 1200, h: 1590 }, 1200, 1600)).toBe(false);
  });
});
