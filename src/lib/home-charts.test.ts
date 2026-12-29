import { describe, expect, it } from "vitest";
import { dayLabels, salesByWeek, weekComparison } from "@/lib/home-charts";
import { lastSevenDays } from "@/lib/home-week";
import { listingPace } from "@/lib/listing-pace";
import { formatMoneyShort } from "@/lib/format";

// Friday, Dec 25, 2026, 3 PM on the device.
const NOW = new Date(2026, 11, 25, 15).getTime();
const at = (day: number, hour = 12, month = 11) => new Date(2026, month, day, hour).toISOString();

describe("sales by week", () => {
  it("cuts whole local days into weeks ending today", () => {
    const weeks = salesByWeek([
      { soldAt: at(25), total: 10.5 },
      { soldAt: at(19, 0), total: 20 }, // first minute of this week
      { soldAt: at(18, 23), total: 40 }, // the day before: last week
      { soldAt: at(28, 0, 10), total: 7 }, // first minute of the oldest week
      { soldAt: at(27, 23, 10), total: 99 }, // too old
    ], NOW, null);
    expect(weeks.map((w) => w.total)).toEqual([7, 0, 40, 30.5]);
    expect(new Date(weeks[3].start).getDate()).toBe(19);
  });

  it("ends on the same number as the line above it", () => {
    const sales = [{ soldAt: at(19, 0), total: 20, qty: 1 }, { soldAt: at(18, 23), total: 40, qty: 1 }, { soldAt: at(25), total: 5.25, qty: 1 }];
    expect(salesByWeek(sales, NOW, null)[3].total).toBe(lastSevenDays(sales, NOW).revenue);
    expect(salesByWeek(sales, NOW, 186)[3].total).toBe(186);
  });

  it("compares with last week", () => {
    const say = (before: number, now: number) => weekComparison([{ start: 0, total: before }, { start: 1, total: now }], formatMoneyShort);
    expect(say(142, 186)).toBe("$44 more than last week");
    expect(say(186, 142)).toBe("Last week $186");
    expect(say(50, 50)).toBe("Same as last week");
    expect(say(0, 50)).toBeNull();
  });
});

describe("listings per day", () => {
  it("counts by the device's days and adds up to the headline", () => {
    const now = Date.parse("2026-12-25T03:30:00Z"); // Dec 24, 10:30 PM in Miami
    const listedAt = [
      "2026-12-25T03:00:00Z", // tonight, already the 25th in UTC
      "2026-12-24T04:30:00Z", // Dec 23, 11:30 PM
      "2026-12-18T05:00:00Z", // Dec 18, midnight: the oldest day
      "2026-12-18T04:59:00Z", // Dec 17: too old
      "2026-12-26T00:00:00Z", // scheduled
      null,
    ];
    const p = listingPace({ listedAt, draftsWaiting: 0, goal: 20, lastListedAt: listedAt[0], tzOffsetMin: 300 }, now);
    expect(p.days).toEqual([1, 0, 0, 0, 0, 1, 1]);
    expect(p.thisWeek).toBe(3);
  });

  it("labels the days", () => {
    expect(dayLabels(NOW)).toEqual(["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Today"]);
  });
});
