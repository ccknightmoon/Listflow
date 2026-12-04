import { describe, it, expect } from "vitest";
import { AGE_CHIPS, BULK_DEFAULT_AGE, HOME_DEFAULT_AGE, countByAge, matchesStaleFilter, parseAgeDays, bulkLowerLabel, hasWatcherData, daysListed } from "./stale-listings";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const at = (days: number, watchCount: number | null = null) => ({ startTime: new Date(NOW - days * 86_400_000).toISOString(), watchCount });

describe("stale age chips", () => {
  it("chips are 30/60/90/180; bulk entry defaults to 90, Home to 30", () => {
    expect([...AGE_CHIPS]).toEqual([30, 60, 90, 180]);
    expect(BULK_DEFAULT_AGE).toBe(90);
    expect(HOME_DEFAULT_AGE).toBe(30);
  });
  it("counts per chip (Sel's case: 30+ is far more than 90+)", () => {
    const items = [at(10), at(30), at(59), at(60), at(89), at(90), at(179), at(180), at(400), { startTime: null }];
    expect(Object.fromEntries(countByAge(items, AGE_CHIPS, {}, NOW))).toEqual({ 30: 8, 60: 6, 90: 4, 180: 2 });
  });
  it("90+ means listed at least 90 full days", () => {
    expect(matchesStaleFilter(at(89.9), { minDays: 90 }, NOW)).toBe(false);
    expect(matchesStaleFilter(at(90), { minDays: 90 }, NOW)).toBe(true);
    expect(daysListed("not a date", NOW)).toBeNull();
  });
  it("0 watchers only keeps known zeros; skip-recent drops young items", () => {
    expect(matchesStaleFilter(at(100, 0), { minDays: 30, zeroWatchersOnly: true }, NOW)).toBe(true);
    expect(matchesStaleFilter(at(100, 2), { minDays: 30, zeroWatchersOnly: true }, NOW)).toBe(false);
    expect(matchesStaleFilter(at(100, null), { minDays: 30, zeroWatchersOnly: true }, NOW)).toBe(false);
    expect(matchesStaleFilter(at(40), { minDays: 30, skipRecentDays: 45 }, NOW)).toBe(false);
    expect(matchesStaleFilter(at(50), { minDays: 30, skipRecentDays: 45 }, NOW)).toBe(true);
    expect(hasWatcherData([at(1)])).toBe(false);
    expect(hasWatcherData([at(1, 0)])).toBe(true);
  });
  it("custom days parse safely", () => {
    expect(parseAgeDays("120")).toBe(120);
    expect(parseAgeDays(" 45 ")).toBe(45);
    expect(parseAgeDays("0")).toBeNull();
    expect(parseAgeDays("-5")).toBeNull();
    expect(parseAgeDays("abc")).toBeNull();
    expect(parseAgeDays("99999")).toBe(3650);
  });
  it("bulk label = the exact set", () => {
    expect(bulkLowerLabel(537, { minDays: 90 })).toBe("Lower prices on 537 listed 90+ days");
    expect(bulkLowerLabel(1019, { minDays: 30, zeroWatchersOnly: true }, " polo ")).toBe("Lower prices on 1,019 listed 30+ days, 0 watchers matching “polo”");
  });
});
