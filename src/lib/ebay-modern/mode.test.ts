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
  it("the global switch never moves a write (even with EBAY_MODERN_WRITES=1)", () => {
    const env = { EBAY_API_MODE: "modern", EBAY_MODERN_WRITES: "1" };
    for (const c of WRITE_CALLS) expect(apiModeFor(c, env), c).toBe("legacy");
  });
  it("a write needs its own override AND EBAY_MODERN_WRITES=1 (exactly '1')", () => {
    expect(apiModeFor("EndItem", { EBAY_API_MODE_ENDITEM: "modern" })).toBe("legacy");
    expect(apiModeFor("EndItem", { EBAY_API_MODE_ENDITEM: "modern", EBAY_MODERN_WRITES: "true" })).toBe("legacy");
    expect(apiModeFor("EndItem", { EBAY_API_MODE_ENDITEM: "modern", EBAY_MODERN_WRITES: "1" })).toBe("modern");
    // one write on doesn't move another
    expect(apiModeFor("AddFixedPriceItem", { EBAY_API_MODE_ENDITEM: "modern", EBAY_MODERN_WRITES: "1" })).toBe("legacy");
  });
  it("offers stay legacy (no documented seller-side list query yet)", () => {
    const env = { EBAY_API_MODE: "modern", EBAY_API_MODE_RESPONDTOBESTOFFER: "modern", EBAY_API_MODE_GETBESTOFFERS: "modern", EBAY_MODERN_WRITES: "1" };
    expect(apiModeFor("GetBestOffers", env)).toBe("legacy");
    expect(apiModeFor("RespondToBestOffer", env)).toBe("legacy");
  });
  it("buyer questions stay legacy until the reply call is modern too (ids differ)", () => {
    expect(apiModeFor("GetMemberMessages", { EBAY_API_MODE: "modern" })).toBe("legacy");
    const both = { EBAY_API_MODE: "modern", EBAY_API_MODE_ADDMEMBERMESSAGERTQ: "modern", EBAY_MODERN_WRITES: "1" };
    expect(apiModeFor("GetMemberMessages", both)).toBe("modern");
    expect(apiModeFor("AddMemberMessageRTQ", both)).toBe("modern");
    // reply on but the read off -> reply stays legacy too
    expect(apiModeFor("AddMemberMessageRTQ", { EBAY_API_MODE_ADDMEMBERMESSAGERTQ: "modern", EBAY_MODERN_WRITES: "1", EBAY_API_MODE_GETMEMBERMESSAGES: "legacy" })).toBe("legacy");
  });
  it("read calls that are ready switch with the global flag", () => {
    for (const c of ["GetMyeBaySelling", "GetItem", "GetSellerTransactions", "GetSellerEvents", "GetUser", "GetStore"] as const) expect(apiModeFor(c, { EBAY_API_MODE: "modern" }), c).toBe("modern");
  });
  it("lists every call once", () => {
    expect(new Set([...READ_CALLS, ...WRITE_CALLS]).size).toBe(READ_CALLS.length + WRITE_CALLS.length);
  });
});
