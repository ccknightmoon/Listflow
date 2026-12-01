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
  it("rollout modes for reads: shadow / auto / modern; writes never shadow", async () => {
    const { readModeFor } = await import("./mode");
    expect(readModeFor("GetItem", {})).toBe("legacy");
    expect(readModeFor("GetItem", { EBAY_API_MODE: "shadow" })).toBe("shadow");
    expect(readModeFor("GetItem", { EBAY_API_MODE: "AUTO" })).toBe("auto");
    expect(readModeFor("GetItem", { EBAY_API_MODE: "shadow", EBAY_API_MODE_GETITEM: "modern" })).toBe("modern");
    expect(readModeFor("GetItem", { EBAY_API_MODE: "bogus" })).toBe("legacy");
    // shadow never serves modern answers, so apiModeFor stays legacy
    expect(apiModeFor("GetItem", { EBAY_API_MODE: "shadow" })).toBe("legacy");
    expect(apiModeFor("GetItem", { EBAY_API_MODE: "auto" })).toBe("legacy");
    // writes: shadow/auto anywhere = legacy
    for (const c of WRITE_CALLS) {
      expect(readModeFor(c, { EBAY_API_MODE: "shadow", [`EBAY_API_MODE_${c.toUpperCase()}`]: "shadow", EBAY_MODERN_WRITES: "1" }), c).toBe("legacy");
      expect(apiModeFor(c, { EBAY_API_MODE: "auto", [`EBAY_API_MODE_${c.toUpperCase()}`]: "auto", EBAY_MODERN_WRITES: "1" }), c).toBe("legacy");
    }
    // not built = legacy even in shadow
    expect(readModeFor("GetBestOffers", { EBAY_API_MODE: "shadow" })).toBe("legacy");
    // paired read: can be compared, but only serves modern with its reply call
    expect(readModeFor("GetMemberMessages", { EBAY_API_MODE: "shadow" })).toBe("shadow");
    expect(readModeFor("GetMemberMessages", { EBAY_API_MODE: "modern" })).toBe("shadow");
    expect(readModeFor("GetMemberMessages", { EBAY_API_MODE: "modern", EBAY_API_MODE_ADDMEMBERMESSAGERTQ: "modern", EBAY_MODERN_WRITES: "1" })).toBe("modern");
  });
  it("the planned production env (reads=shadow, writes unset) moves no write and serves no modern answer", async () => {
    const { readModeFor } = await import("./mode");
    const env = { EBAY_API_MODE: "shadow", ADMIN_USER_IDS: "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61" };
    for (const r of apiModeSummary(env)) expect(r.mode, r.call).toBe("legacy");
    for (const c of READ_CALLS) expect(["legacy", "shadow"]).toContain(readModeFor(c, env));
  });
});
