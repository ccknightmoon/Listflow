import { describe, it, expect } from "vitest";
import { apiModeFor, apiModeSummary, MODERN_READY, READ_CALLS, WRITE_CALLS } from "./mode";

describe("EBAY_API_MODE switch", () => {
  it("empty env -> every call legacy", () => {
    for (const r of apiModeSummary({})) expect(r.mode, r.call).toBe("legacy");
  });
  it("only the exact word 'modern' switches", () => {
    expect(apiModeFor("GetItem", { EBAY_API_MODE: "1" })).toBe("legacy");
    expect(apiModeFor("GetItem", { EBAY_API_MODE: "true" })).toBe("legacy");
    expect(apiModeFor("GetItem", { EBAY_API_MODE: "Modern " })).toBe("modern");
  });
  it("per-call override wins both ways", () => {
    expect(apiModeFor("GetItem", { EBAY_API_MODE_GETITEM: "modern" })).toBe("modern");
    expect(apiModeFor("GetMyeBaySelling", { EBAY_API_MODE_GETITEM: "modern" })).toBe("legacy");
    expect(apiModeFor("GetItem", { EBAY_API_MODE: "modern", EBAY_API_MODE_GETITEM: "legacy" })).toBe("legacy");
  });
  it("calls without a modern version stay legacy", () => {
    expect(MODERN_READY.has("GetBestOffers")).toBe(false);
    expect(apiModeFor("GetBestOffers", { EBAY_API_MODE: "modern" })).toBe("legacy");
  });
  it("calls that write to eBay never go modern (even with everything on)", () => {
    const env = { EBAY_API_MODE: "modern", EBAY_MODERN_WRITES: "1" };
    for (const c of WRITE_CALLS) expect(apiModeFor(c, env), c).toBe("legacy");
    for (const c of WRITE_CALLS) expect(MODERN_READY.has(c), c).toBe(false);
  });
  it("buyer questions stay legacy until the reply call is modern too (ids differ)", () => {
    expect(apiModeFor("GetMemberMessages", { EBAY_API_MODE: "modern" })).toBe("legacy");
  });
  it("read calls that are ready switch with the global flag", () => {
    for (const c of ["GetMyeBaySelling", "GetItem", "GetSellerTransactions"] as const) expect(apiModeFor(c, { EBAY_API_MODE: "modern" }), c).toBe("modern");
  });
  it("lists every call once", () => {
    expect(new Set([...READ_CALLS, ...WRITE_CALLS]).size).toBe(READ_CALLS.length + WRITE_CALLS.length);
  });
});
