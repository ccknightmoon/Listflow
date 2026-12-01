import { describe, it, expect } from "vitest";
import { modernPromptActive, missingModernScopes, EBAY_MODERN_SCOPE_LIST } from "./ebay-oauth";

describe("new-API reconnect prompt", () => {
  it("appears by itself once the migration is on, never before", () => {
    expect(modernPromptActive({})).toBe(false);
    expect(modernPromptActive({ EBAY_API_MODE: "legacy" })).toBe(false);
    expect(modernPromptActive({ EBAY_API_MODE: "shadow" })).toBe(true);
    expect(modernPromptActive({ EBAY_API_MODE_GETITEM: "modern" })).toBe(true);
    expect(modernPromptActive({ EBAY_API_MODE: "auto" })).toBe(true);
  });
  it("lists what's missing; a full modern grant = nothing missing", () => {
    expect(missingModernScopes(null)).toEqual(["listingRead", "messages", "listing", "identity", "stores"]);
    expect(missingModernScopes(EBAY_MODERN_SCOPE_LIST.join(" "))).toEqual([]);
  });
});
