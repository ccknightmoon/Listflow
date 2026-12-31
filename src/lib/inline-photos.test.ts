import { describe, expect, it, vi } from "vitest";
import { fitInline, fitsInline, INLINE_BUDGET } from "./inline-photos";

const pic = (n: number) => "x".repeat(n);
// Like a JPEG: size follows the area of the picture (full size = 1600 px).
const shrinker = (full: string[]) => vi.fn(async (i: number, dim: number) => pic(Math.round(full[i].length * (dim / 1600) ** 2)));

describe("photos sent inside a request", () => {
  it("photos that fit are sent untouched", async () => {
    const full = [pic(500_000), pic(900_000)];
    const shrink = shrinker(full);
    expect(await fitInline(full, shrink)).toEqual(full);
    expect(shrink).not.toHaveBeenCalled();
  });

  it("Sel's polo: four full-size photos (~6 MB) go under the limit, none left out", async () => {
    const full = [pic(1_700_000), pic(1_450_000), pic(1_600_000), pic(1_300_000)];
    expect(fitsInline(full)).toBe(false);
    const out = await fitInline(full, shrinker(full));
    expect(out.every(Boolean)).toBe(true);
    expect(out.reduce((n, p) => n + p!.length, 0)).toBeLessThanOrEqual(INLINE_BUDGET);
    expect(INLINE_BUDGET).toBeLessThan(4_500_000);
  });

  it("photos that can't be made smaller are left out instead of failing the item", async () => {
    const out = await fitInline([pic(3_000_000), pic(2_000_000), null], async () => { throw new Error("dead photo"); });
    expect(out.map((p) => p?.length ?? 0)).toEqual([0, 2_000_000, 0]);
  });
});
