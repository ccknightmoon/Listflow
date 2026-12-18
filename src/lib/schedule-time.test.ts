import { describe, expect, it } from "vitest";
import { formatScheduled, parseScheduleAt, scheduleQuickPicks, toLocalInputValue } from "./schedule-time";

const NOW = Date.parse("2026-12-07T15:00:00Z");

describe("parseScheduleAt", () => {
  it("is null when nothing is asked", () => {
    expect(parseScheduleAt(undefined, NOW)).toBeNull();
    expect(parseScheduleAt("", NOW)).toBeNull();
  });
  it("accepts 15 min to 3 weeks ahead, rounded to the minute", () => {
    expect(parseScheduleAt("2026-12-08T00:00:42.500Z", NOW)).toEqual({ ok: true, iso: "2026-12-08T00:00:00.000Z" });
    expect(parseScheduleAt("2026-12-07T15:15:00Z", NOW)).toMatchObject({ ok: true });
  });
  it("refuses past, too-soon, too-far and junk", () => {
    expect(parseScheduleAt("2026-12-07T14:00:00Z", NOW)).toMatchObject({ ok: false });
    expect(parseScheduleAt("2026-12-07T15:05:00Z", NOW)).toMatchObject({ ok: false });
    expect(parseScheduleAt("2026-12-29T15:00:00Z", NOW)).toMatchObject({ ok: false, error: expect.stringContaining("3 weeks") });
    expect(parseScheduleAt("soon", NOW)).toMatchObject({ ok: false });
    expect(parseScheduleAt(5, NOW)).toMatchObject({ ok: false });
  });
});

describe("scheduleQuickPicks", () => {
  it("offers tonight 7 PM and tomorrow 8 AM in the morning", () => {
    const now = new Date(2026, 11, 7, 10, 0);
    const p = scheduleQuickPicks(now);
    expect(p.map((x) => x.label)).toEqual(["Tonight 7 PM", "Tomorrow 8 AM"]);
    expect(p[0].at.getHours()).toBe(19);
    expect(p[0].at.getDate()).toBe(7);
  });
  it("moves the evening pick to tomorrow once it's late", () => {
    const p = scheduleQuickPicks(new Date(2026, 11, 7, 18, 50));
    expect(p.map((x) => x.label)).toEqual(["Tomorrow 8 AM", "Tomorrow 7 PM"]);
  });
});

describe("formatting", () => {
  it("shows weekday and time", () => {
    const d = new Date(2026, 11, 8, 19, 0);
    expect(formatScheduled(d, new Date(2026, 11, 7, 10))).toBe("Tue 7:00 PM");
    expect(formatScheduled(d, new Date(2026, 11, 1, 10))).toBe("Tue, Dec 8 7:00 PM");
    expect(toLocalInputValue(d)).toBe("2026-12-08T19:00");
  });
});

describe("rescheduleXml", () => {
  it("only sends the item id and new time", async () => {
    const { rescheduleXml } = await import("./schedule-time");
    expect(rescheduleXml("123456789012", "2026-12-08T00:00:00.000Z")).toContain("<Item><ItemID>123456789012</ItemID><ScheduleTime>2026-12-08T00:00:00.000Z</ScheduleTime></Item>");
  });
});

describe("scheduleAtForPublish (queued job runs late)", () => {
  it("keeps a time still ahead, lists now when it's passed or under 2 min", async () => {
    const { scheduleAtForPublish } = await import("./schedule-time");
    expect(scheduleAtForPublish(undefined, NOW)).toEqual({ iso: null });
    expect(scheduleAtForPublish("2026-12-07T15:05:30Z", NOW)).toEqual({ iso: "2026-12-07T15:05:00.000Z" });
    expect(scheduleAtForPublish("2026-12-07T15:01:00Z", NOW)).toMatchObject({ iso: null, note: expect.any(String) });
    expect(scheduleAtForPublish("2026-12-07T14:00:00Z", NOW)).toMatchObject({ iso: null });
    expect(scheduleAtForPublish("junk", NOW)).toMatchObject({ error: expect.any(String) });
    expect(scheduleAtForPublish("2027-01-05T15:00:00Z", NOW)).toMatchObject({ error: expect.stringContaining("3 weeks") });
    // 21.5 days ahead: eBay would refuse it, so it's refused here with a clear message.
    expect(scheduleAtForPublish(new Date(NOW + 21.5 * 86_400_000).toISOString(), NOW)).toMatchObject({ error: expect.stringContaining("3 weeks") });
  });
  it("quick picks need 20+ min lead", () => {
    expect(scheduleQuickPicks(new Date(2026, 11, 7, 18, 44)).map((x) => x.label)).toEqual(["Tomorrow 8 AM", "Tomorrow 7 PM"]);
    expect(scheduleQuickPicks(new Date(2026, 11, 7, 18, 39)).map((x) => x.label)[0]).toBe("Tonight 7 PM");
  });
});

describe("startNowXml (List now on a scheduled listing)", () => {
  it("removes the start time (eBay KB 1842)", async () => {
    const { startNowXml } = await import("./schedule-time");
    const x = startNowXml("123456789012");
    expect(x).toContain("<Item><ItemID>123456789012</ItemID></Item>");
    expect(x).toContain("<DeletedField>Item.ScheduleTime</DeletedField>");
  });
});

describe("skuOnlyXml", () => {
  it("sends only the item number and the SKU", async () => {
    const { skuOnlyXml } = await import("./schedule-time");
    const x = skuOnlyXml("123456789012", "18-42<x>");
    expect(x).toContain("<Item><ItemID>123456789012</ItemID><SKU>1842x</SKU></Item>");
    expect(x).not.toContain("ScheduleTime");
    expect(x).not.toContain("PictureDetails");
  });
});
