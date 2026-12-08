// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from "vitest";
import { hasRecentServerWork, markJobsStarted, markSwept, shouldSweepOnOpen } from "@/lib/jobs/client";
import { forgetParkedBatch, readParkedBatch, rememberParkedBatch } from "@/lib/parked-batch";

const H = 60 * 60_000;
beforeEach(() => localStorage.clear());

describe("app-open queue sweep only when it can matter (Dec 8 review)", () => {
  it("fresh device: one safety sweep, then quiet for 6 hours", () => {
    const t = 100 * 24 * H;
    expect(shouldSweepOnOpen(t)).toBe(true);
    markSwept(t);
    expect(shouldSweepOnOpen(t + H)).toBe(false);
    expect(shouldSweepOnOpen(t + 7 * H)).toBe(true);
  });
  it("work handed to the server in the last day: sweep every open", () => {
    const t = 100 * 24 * H;
    markSwept(t);
    markJobsStarted(t);
    expect(shouldSweepOnOpen(t + H)).toBe(true);
    markSwept(t + 24 * H);
    expect(shouldSweepOnOpen(t + 25 * H)).toBe(false);
    expect(hasRecentServerWork(14, t + 13 * 24 * H)).toBe(true);
    expect(hasRecentServerWork(14, t + 15 * 24 * H)).toBe(false);
  });
});

describe("a batch set aside by new photos stays reachable from Home", () => {
  it("remembered for 3 days, then gone; tapping forgets it", () => {
    rememberParkedBatch(5, 1000);
    expect(readParkedBatch(1000 + 24 * H)).toBe(5);
    expect(readParkedBatch(1000 + 73 * H)).toBe(0);
    forgetParkedBatch();
    expect(readParkedBatch(1000)).toBe(0);
    rememberParkedBatch(0, 1000);
    expect(readParkedBatch(1000)).toBe(0);
  });
});
