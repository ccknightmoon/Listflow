import { describe, it, expect } from "vitest";
import { v3FromRow, v3PatchToColumns } from "./v3-settings";

describe("release/v3 settings", () => {
  it("no row / missing columns: every automation OFF, photo fix ON for new uploads", () => {
    const s = v3FromRow(null);
    expect(s.photoEnhance.enabled).toBe(true);
    expect(s.aiHistory).toBe(false);
    expect(s.smartRelist.enabled).toBe(false);
    expect(s.bundleOffers.enabled).toBe(false);
    expect(s.weeklySummary).toEqual({ email: false, push: false, lastSentAt: null });
  });
  it("junk is clamped, never turns anything on", () => {
    const s = v3FromRow({ smart_relist: { enabled: "yes", minDays: 2, maxPerRun: 999 }, bundle_offers: { enabled: 1, percentOff: 90 }, ai_history_enabled: "true" });
    expect(s.smartRelist).toMatchObject({ enabled: false, minDays: 30, maxPerRun: 10 }); // at most 10 relists a day
    expect(s.bundleOffers).toMatchObject({ enabled: false, percentOff: 30 });
    expect(s.aiHistory).toBe(false);
  });
  it("patch maps to columns, refuses unknown keys, never lets the client set lastSentAt", () => {
    expect(v3PatchToColumns({ smartRelist: { enabled: true } })).toEqual({ values: { smart_relist: { enabled: true, minDays: 60, maxPerRun: 10, skipWatchersAtOrAbove: 3 } } });
    expect(v3PatchToColumns({ hack: 1 })).toEqual({ error: "Unknown setting hack." });
    expect(v3PatchToColumns({ weeklySummary: { email: true, lastSentAt: "2020-01-01" } })).toEqual({ values: { weekly_summary: { email: true, push: false } } });
    expect(v3PatchToColumns({})).toHaveProperty("error");
  });
});
