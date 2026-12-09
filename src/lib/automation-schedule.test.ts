import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_SCHEDULE, dueParts, hourLabel, localClock, parseSchedule, parseSchedulePatch } from "./automation-schedule";

// 2026-12-09 10:30 UTC = 5:30 AM in New York (EST, UTC-5).
const AT = (iso: string) => Date.parse(iso);

describe("automation schedule", () => {
  it("defaults every seller to the recommended times", () => {
    expect(parseSchedule(null)).toEqual({ ...DEFAULT_SCHEDULE, timeZoneSet: false });
    expect(DEFAULT_SCHEDULE).toMatchObject({ morningHour: 5, offersHour: 19, bundlesHour: 20, timeZone: "America/New_York" });
  });
  it("reads the local clock in the seller's time zone", () => {
    expect(localClock(AT("2026-12-09T10:30:00Z"), "America/New_York")).toEqual({ date: "2026-12-09", hour: 5 });
    expect(localClock(AT("2026-12-10T00:30:00Z"), "America/New_York")).toEqual({ date: "2026-12-09", hour: 19 });
    expect(localClock(AT("2026-12-09T13:30:00Z"), "America/Los_Angeles")).toEqual({ date: "2026-12-09", hour: 5 });
  });
  it("runs price drops at 5 AM, offers at 7 PM, bundles at 8 PM local, once a day", () => {
    const s = DEFAULT_SCHEDULE;
    expect(dueParts(s, null, AT("2026-12-09T09:30:00Z"))).toEqual([]); // 4:30 AM
    expect(dueParts(s, null, AT("2026-12-09T10:05:00Z"))).toEqual(["morning"]);
    expect(dueParts(s, { morning: "2026-12-09" }, AT("2026-12-09T11:05:00Z"))).toEqual([]);
    expect(dueParts(s, { morning: "2026-12-09" }, AT("2026-12-10T00:10:00Z"))).toEqual(["offers"]);
    expect(dueParts(s, { morning: "2026-12-09", offers: "2026-12-09" }, AT("2026-12-10T01:10:00Z"))).toEqual(["bundles"]);
  });
  it("makes up a skipped hour, but not much later", () => {
    expect(dueParts(DEFAULT_SCHEDULE, null, AT("2026-12-09T12:10:00Z"))).toEqual(["morning"]); // 7 AM
    expect(dueParts(DEFAULT_SCHEDULE, null, AT("2026-12-09T13:10:00Z"))).toEqual([]); // 8 AM
  });
  it("follows the seller's own time zone and hours", () => {
    const s = { timeZone: "America/Los_Angeles", morningHour: 6, offersHour: 18, bundlesHour: 21 };
    expect(dueParts(s, null, AT("2026-12-09T14:00:00Z"))).toEqual(["morning"]); // 6 AM PST
    expect(dueParts(s, null, AT("2026-12-10T02:00:00Z"))).toEqual(["offers"]); // 6 PM PST
  });
  it("validates changes", () => {
    expect(parseSchedulePatch({ offersHour: 18, timeZone: "America/Chicago" })).toEqual({ values: { offersHour: 18, timeZone: "America/Chicago" } });
    expect(parseSchedulePatch({ offersHour: 24 })).toHaveProperty("error");
    expect(parseSchedulePatch({ timeZone: "Mars/Base" })).toHaveProperty("error");
  });
  it("labels hours plainly", () => {
    expect([0, 5, 12, 19, 20].map(hourLabel)).toEqual(["12 AM", "5 AM", "12 PM", "7 PM", "8 PM"]);
  });
  it("vercel.json calls the cron route in every UTC hour", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    const hours = v.crons.filter((c) => c.path === "/api/cron/snapshot-listings").map((c) => c.schedule);
    expect(hours.sort()).toEqual(Array.from({ length: 24 }, (_, h) => `0 ${h} * * *`).sort());
  });
});
