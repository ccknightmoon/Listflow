import { describe, expect, it } from "vitest";
import { skuFromNeighbors } from "@/lib/sku-run";

describe("skuFromNeighbors", () => {
  it("fills a gap between two agreeing neighbours", () => {
    expect(skuFromNeighbors(["1791", "1792", undefined, "1794"], 2)).toBe("1793");
    expect(skuFromNeighbors(["1791", undefined, undefined, "1794"], 2)).toBe("1793");
  });
  it("offers nothing when the neighbours don't fit a plain run", () => {
    expect(skuFromNeighbors(["1792", undefined, "1795"], 1)).toBeNull();
    expect(skuFromNeighbors(["1792", undefined, "1792"], 1)).toBeNull();
  });
  it("uses a direct neighbour on one side only", () => {
    expect(skuFromNeighbors(["1792", undefined], 1)).toBe("1793");
    expect(skuFromNeighbors([undefined, "1793"], 0)).toBe("1792");
    expect(skuFromNeighbors(["1792", undefined, undefined], 2)).toBeNull();
  });
  it("never offers a number another item has, or for an item that has one", () => {
    expect(skuFromNeighbors(["1792", undefined, "1793"], 1)).toBeNull();
    expect(skuFromNeighbors(["1792", "1793"], 1)).toBeNull();
    expect(skuFromNeighbors(["1792", undefined, "1794", "1793"], 1)).toBeNull();
  });
  it("keeps leading zeros and ignores non-numeric SKUs", () => {
    expect(skuFromNeighbors(["0099", undefined, "0101"], 1)).toBe("0100");
    expect(skuFromNeighbors(["ABC1", undefined], 1)).toBeNull();
  });
});
