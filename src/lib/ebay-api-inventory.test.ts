import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { TRADING_CALLS, KNOWN_DEPRECATED, callsNearShutdown } from "./ebay-api-inventory";
import { apiModeFor, READ_CALLS, WRITE_CALLS, type TradingCallName } from "./ebay-modern/mode";

// Every Trading call the code sends: the XML request root (<XRequest xmlns=...>),
// tradingRequest("X", ...) and the publish path's TradingCall type.
function tradingCallsInSource(): Set<string> {
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f) && !/\.test\./.test(f)) {
        const src = readFileSync(p, "utf8");
        for (const m of src.matchAll(/tradingRequest\(\s*["'`]([A-Za-z]+)["'`]/g)) found.add(m[1]);
        for (const m of src.matchAll(/<([A-Za-z]+)Request xmlns="urn:ebay:apis/g)) found.add(m[1]);
        for (const t of src.matchAll(/type TradingCall = ([^;]+);/g)) for (const m of t[1].matchAll(/"([A-Za-z]+)"/g)) found.add(m[1]);
      }
    }
  };
  walk(path.resolve(__dirname, ".."));
  return found;
}

describe("eBay API deprecation watch", () => {
  const used = tradingCallsInSource();
  it("finds the calls (sanity)", () => {
    expect(used.has("AddFixedPriceItem")).toBe(true);
    expect(used.has("GetMyeBaySelling")).toBe(true);
  });
  it("every Trading call in the code is in the inventory", () => {
    for (const c of used) expect(TRADING_CALLS, `add ${c} to src/lib/ebay-api-inventory.ts`).toHaveProperty(c);
  });
  it("never uses a call eBay has deprecated or shut down", () => {
    for (const c of used) expect(KNOWN_DEPRECATED, c).not.toHaveProperty(c);
  });
  // eBay shuts the whole Trading API down on 2027-06-30. This fails from
  // April 1, 2027 for any call whose default is still legacy -- the
  // migration target (MIGRATION-EBAY-2027.md) is all calls modern by March.
  it("no call still on the legacy API by default is within 90 days of eBay's shutdown", () => {
    const legacyDefault = callsNearShutdown(Date.now(), 90).filter((c) => c in TRADING_CALLS && apiModeFor(c as TradingCallName, { EBAY_API_MODE: "modern" }) === "legacy");
    expect(legacyDefault).toEqual([]);
  });
  it("every Trading call is in the migration adapter's read/write lists", () => {
    const listed = new Set<string>([...READ_CALLS, ...WRITE_CALLS]);
    for (const c of Object.keys(TRADING_CALLS)) expect(listed.has(c), `${c} missing from src/lib/ebay-modern/mode.ts`).toBe(true);
  });
  it("every Trading call Listflow uses is marked with eBay's 2027-06-30 shutdown", () => {
    for (const c of used) expect(TRADING_CALLS[c]?.decommission, c).toBe("2027-06-30");
  });
});
