import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_SCHEDULE, dueParts, duePartsDetailed, isOffReason, hourLabel, localClock, parseSchedule, parseSchedulePatch } from "./automation-schedule";

// 2026-12-09 10:30 UTC = 5:30 AM in New York (EST, UTC-5).
const AT = (iso: string) => Date.parse(iso);

describe("automation schedule", () => {
  it("defaults every seller to the recommended times", () => {
    expect(parseSchedule(null)).toEqual({ ...DEFAULT_SCHEDULE, digestHour: null, timeZoneSet: false });
    expect(parseSchedule({ digestHour: 8 }).digestHour).toBe(8);
    expect(DEFAULT_SCHEDULE).toEqual({ morningHour: 5, offersHour: 19, timeZone: "America/New_York" });
  });
  it("reads the local clock in the seller's time zone", () => {
    expect(localClock(AT("2026-12-09T10:30:00Z"), "America/New_York")).toEqual({ date: "2026-12-09", hour: 5 });
    expect(localClock(AT("2026-12-10T00:30:00Z"), "America/New_York")).toEqual({ date: "2026-12-09", hour: 19 });
    expect(localClock(AT("2026-12-09T13:30:00Z"), "America/Los_Angeles")).toEqual({ date: "2026-12-09", hour: 5 });
  });
  it("runs price drops at 5 AM, offers at 7 PM local, once a day (no bundle messages)", () => {
    const s = DEFAULT_SCHEDULE;
    expect(dueParts(s, null, AT("2026-12-09T09:30:00Z"))).toEqual([]); // 4:30 AM
    expect(dueParts(s, null, AT("2026-12-09T10:05:00Z"))).toEqual(["morning"]);
    const m = { morning: "2026-12-09", morningDone: "2026-12-09" };
    expect(dueParts(s, m, AT("2026-12-09T11:05:00Z"))).toEqual([]);
    expect(dueParts(s, m, AT("2026-12-10T00:10:00Z"))).toEqual(["offers"]);
    expect(dueParts(s, { ...m, offers: "2026-12-09", offersDone: "2026-12-09" }, AT("2026-12-10T01:10:00Z"))).toEqual([]);
  });
  it("retries a part that started but never finished, once, after 3 minutes", () => {
    const s = DEFAULT_SCHEDULE;
    const started = { morning: "2026-12-09", morningAt: "2026-12-09T10:05:00Z" };
    expect(duePartsDetailed(s, started, AT("2026-12-09T10:06:00Z"))).toEqual([]);
    expect(duePartsDetailed(s, started, AT("2026-12-09T11:05:00Z"))).toEqual([{ part: "morning", claim: "morningRetry", date: "2026-12-09" }]);
    expect(duePartsDetailed(s, { ...started, morningRetry: "2026-12-09" }, AT("2026-12-09T12:05:00Z"))).toEqual([]);
    expect(duePartsDetailed(s, { ...started, morningDone: "2026-12-09" }, AT("2026-12-09T11:05:00Z"))).toEqual([]);
  });
  it("makes up a skipped hour, but not much later", () => {
    expect(dueParts(DEFAULT_SCHEDULE, null, AT("2026-12-09T12:10:00Z"))).toEqual(["morning"]); // 7 AM
    expect(dueParts(DEFAULT_SCHEDULE, null, AT("2026-12-09T13:10:00Z"))).toEqual([]); // 8 AM
  });
  it("follows the seller's own time zone and hours", () => {
    const s = { timeZone: "America/Los_Angeles", morningHour: 6, offersHour: 18 };
    expect(dueParts(s, null, AT("2026-12-09T14:00:00Z"))).toEqual(["morning"]); // 6 AM PST
    expect(dueParts(s, null, AT("2026-12-10T02:00:00Z"))).toEqual(["offers"]); // 6 PM PST
  });
  it("validates changes", () => {
    expect(parseSchedulePatch({ offersHour: 18, timeZone: "America/Chicago" })).toEqual({ values: { offersHour: 18, timeZone: "America/Chicago" } });
    expect(parseSchedulePatch({ offersHour: 24 })).toHaveProperty("error");
    expect(parseSchedulePatch({ timeZone: "Mars/Base" })).toHaveProperty("error");
  });
  it("tells 'switched off' apart from real problems", () => {
    expect(isOffReason(undefined)).toBe(true);
    expect(isOffReason("Off: needs the Settings switch and BUNDLE_OFFERS_ENABLED=1.")).toBe(true);
    expect(isOffReason("Turned off in Settings.")).toBe(true);
    expect(isOffReason("Couldn't read your live listings from eBay.")).toBe(false);
    expect(isOffReason("Out of time for today; the rest go tomorrow.")).toBe(false);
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

describe("hourly automation call (static checks)", () => {
  const cron = readFileSync("src/app/api/cron/snapshot-listings/route.ts", "utf8");
  it("claims each part with one atomic database call", () => {
    expect(cron).toContain('rpc("claim_automation_part"');
    expect(cron).not.toMatch(/upsert\(\{ user_id: userId, automation_last_runs/);
  });
  it("gives every eBay-changing automation a deadline, price drops first", () => {
    expect(cron).not.toContain("runBundleOffers"); // removed (eBay rules)
    for (const fn of ["runMorningAutomations", "runOffersAutomation"]) {
      expect(cron).toMatch(new RegExp(`${fn}\\([^;]*deadline`));
    }
    // Ask-first (Dec 10): the cron goes through approvals-cron, which hands the deadline on.
    const ask = readFileSync("src/lib/approvals-cron.ts", "utf8");
    for (const fn of ["runAging", "runSmartRelist", "runAutoOffers"]) {
      expect(ask).toMatch(new RegExp(`${fn}\\([^;]*deadline`));
    }
    expect(cron.indexOf("runMorningAutomations(")).toBeLessThan(cron.indexOf("snapshotOne(supabase, row"));
  });
  it("backup and event purge run at 3 AM UTC, not during the morning run", () => {
    expect(cron).toContain("GLOBAL_UTC_HOUR = 3");
  });
});
