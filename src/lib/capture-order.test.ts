import { describe, expect, it } from "vitest";
import { captureOrder } from "./capture-order";

describe("captureOrder", () => {
  it("sorts by camera time (picker returned triplets reversed)", () => {
    const times = [3, 2, 1, 6, 5, 4];
    expect(captureOrder(times, [9, 9, 9, 9, 9, 9])).toEqual([2, 1, 0, 5, 4, 3]);
  });
  it("is stable on equal times", () => {
    expect(captureOrder([5, 5, 1], [0, 0, 0])).toEqual([2, 0, 1]);
  });
  it("uses file times only when no photo has a camera time", () => {
    expect(captureOrder([null, null], [20, 10])).toEqual([1, 0]);
  });
  it("keeps picker order when camera times are mixed", () => {
    expect(captureOrder([30, null, 10], [3, 2, 1])).toEqual([0, 1, 2]);
  });
  it("keeps a single photo as is", () => {
    expect(captureOrder([7], [7])).toEqual([0]);
  });
});
