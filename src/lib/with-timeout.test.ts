import { describe, it, expect } from "vitest";
import { withTimeout, isNetworkFailure } from "./with-timeout";

describe("withTimeout", () => {
  it("gives the value when it comes in time", async () => {
    expect(await withTimeout(Promise.resolve(3), 50, () => 0)).toBe(3);
  });
  it("gives the fallback when the promise never settles", async () => {
    expect(await withTimeout(new Promise<number>(() => {}), 20, () => -1)).toBe(-1);
  });
  it("passes a rejection through", async () => {
    await expect(withTimeout(Promise.reject(new Error("x")), 50, () => 0)).rejects.toThrow("x");
  });
  it("spots network failures", () => {
    expect(isNetworkFailure(Object.assign(new Error("No connection"), { network: true }))).toBe(true);
    expect(isNetworkFailure(new Error("Bad request"))).toBe(false);
  });
});
