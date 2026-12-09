import { describe, expect, it } from "vitest";
import { speedStats } from "./speed-stats";

const row = (id: string, at: string, items: number, activeMs: number, wallMs: number) => ({
  created_at: at,
  detail: { sessionId: id, startedAt: at, items, taps: items * 4, activeMs, wallMs, photos: items * 4, listed: items, saved: 0, msPerItem: null, tapsPerItem: null, itemsCorrected: 0, corrected: {} },
});

describe("speedStats", () => {
  it("uses the newest copy of each session and adds up 30 days", () => {
    const s = speedStats([
      row("sessA", "2026-12-08T10:00:00Z", 10, 300_000, 1_800_000),
      row("sessA", "2026-12-08T10:00:00Z", 20, 600_000, 1_800_000),
      row("sessB", "2026-12-01T10:00:00Z", 10, 600_000, 1_800_000),
    ]);
    expect(s.last).toMatchObject({ items: 20, secPerItem: 30, itemsPerHour: 40 });
    expect(s.month).toMatchObject({ sessions: 2, items: 30, secPerItem: 40, itemsPerHour: 30 });
  });
  it("is empty with no finished items", () => {
    expect(speedStats([row("sessC", "2026-12-08T10:00:00Z", 0, 0, 0)])).toEqual({ last: null, month: null });
  });
});
