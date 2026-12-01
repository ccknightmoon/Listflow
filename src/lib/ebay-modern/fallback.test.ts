import { describe, it, expect, vi, afterEach } from "vitest";
import { readWithFallback, _resetFallbackWarnings } from "./fallback";
import { ModernApiError } from "./graphql";

afterEach(() => { vi.unstubAllEnvs(); _resetFallbackWarnings(); vi.restoreAllMocks(); });

describe("readWithFallback", () => {
  it("legacy mode never calls the modern path", async () => {
    const modern = vi.fn(async () => "m");
    expect(await readWithFallback("GetItem", modern, async () => "l")).toBe("l");
    expect(modern).not.toHaveBeenCalled();
  });
  it("modern mode uses the modern answer", async () => {
    vi.stubEnv("EBAY_API_MODE", "modern");
    const legacy = vi.fn(async () => "l");
    expect(await readWithFallback("GetItem", async () => "m", legacy)).toBe("m");
    expect(legacy).not.toHaveBeenCalled();
  });
  it("falls back to legacy on any modern failure (schema, missing permission)", async () => {
    vi.stubEnv("EBAY_API_MODE", "modern");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await readWithFallback("GetItem", async () => { throw new ModernApiError("schema", "Unknown field"); }, async () => "l")).toBe("l");
    expect(await readWithFallback("GetItem", async () => { throw new ModernApiError("scope", "insufficient scope"); }, async () => "l")).toBe("l");
  });
  it("after eBay's shutdown date the modern error surfaces", async () => {
    vi.stubEnv("EBAY_API_MODE", "modern");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(readWithFallback("GetItem", async () => { throw new ModernApiError("http", "x"); }, async () => "l", Date.parse("2027-07-01T00:00:00Z"))).rejects.toThrow("x");
  });
});
