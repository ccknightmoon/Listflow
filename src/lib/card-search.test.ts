import { describe, expect, it, vi } from "vitest";
import { BLANK_JPEG_B64, boundedImage, cardSearchLine, nextInRun, numberItems, smallPieces } from "./card-search";

describe("boundedImage", () => {
  it("uses the sharp copy when it comes in time", async () => {
    const r = await boundedImage(() => Promise.resolve("sharp"), () => Promise.resolve("small"), "blank", 50);
    expect(r).toEqual({ image: "sharp", failed: false });
  });
  it("falls back to the small copy when the sharp one fails", async () => {
    const r = await boundedImage(() => Promise.reject(new Error("x")), () => Promise.resolve("small"), "blank", 50);
    expect(r).toEqual({ image: "small", failed: false });
  });
  it("never hangs: both copies stuck = the blank stand-in", async () => {
    vi.useFakeTimers();
    const never = () => new Promise<string>(() => {});
    const p = boundedImage(never, never, "blank", 8000);
    await vi.advanceTimersByTimeAsync(16_001);
    await expect(p).resolves.toEqual({ image: "blank", failed: true });
    vi.useRealTimers();
  });
  it("a copy that throws right away doesn't hang either", async () => {
    const r = await boundedImage(() => { throw new Error("boom"); }, () => { throw new Error("boom"); }, "blank", 50);
    expect(r.failed).toBe(true);
  });
  it("the blank stand-in is a real JPEG", () => {
    const b = Buffer.from(BLANK_JPEG_B64, "base64");
    expect([b[0], b[1], b[b.length - 2], b[b.length - 1]]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
  });
});

describe("cardSearchLine", () => {
  it("says so when the signal is weak", () => {
    expect(cardSearchLine(15, 73, false)).toBe("Finding SKU photos — 15 of 73 photos checked…");
    expect(cardSearchLine(15, 73, true)).toMatch(/Weak signal: sending a few at a time/);
  });
});

describe("numberItems", () => {
  it("numbers items in order from the start", () => {
    expect(numberItems("1846", 3, {}, new Set())).toEqual({ 0: "1846", 1: "1847", 2: "1848" });
  });
  it("skips numbers already used and keeps SKUs already typed", () => {
    expect(numberItems("1846", 4, { 1: "1900" }, new Set(["1847"]))).toEqual({ 0: "1846", 1: "1900", 2: "1848", 3: "1849" });
  });
  it("keeps leading zeros", () => {
    expect(numberItems("007", 2, {}, new Set())).toEqual({ 0: "007", 1: "008" });
  });
  it("refuses a start that isn't a number", () => {
    expect(numberItems("A12", 2, {}, new Set())).toBeNull();
    expect(numberItems("", 2, {}, new Set())).toBeNull();
  });
});

describe("nextInRun", () => {
  it("is one past the usual run, ignoring one-off numbers", () => {
    expect(nextInRun(["1845", "13337", "1844", "1843", null, "ABC"])).toBe("1846");
  });
  it("null when there's no number SKU", () => {
    expect(nextInRun([null, "", "A1"])).toBeNull();
  });
});

describe("smallPieces (weak signal, Dec 30)", () => {
  it("covers every photo once, in order", () => {
    expect(smallPieces(15)).toEqual([{ start: 0, count: 5 }, { start: 5, count: 5 }, { start: 10, count: 5 }]);
    expect(smallPieces(4)).toEqual([{ start: 0, count: 4 }]);
    expect(smallPieces(11).reduce((n, p) => n + p.count, 0)).toBe(11);
  });
});
