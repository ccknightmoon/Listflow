import { describe, it, expect } from "vitest";
import { shipByStatus, sortForShipping, dueTodayCount } from "./ship-by";

const TZ = "America/New_York";
const now = Date.parse("2026-12-09T15:00:00Z"); // 10 AM in New York

describe("ship-by", () => {
  it("labels late, today, tomorrow and later in the seller's zone", () => {
    expect(shipByStatus("2026-12-09T12:00:00Z", now, TZ).tone).toBe("overdue");
    expect(shipByStatus("2026-12-10T04:00:00Z", now, TZ)).toEqual({ tone: "today", text: "Ship by today" }); // 11 PM NY Dec 9
    expect(shipByStatus("2026-12-10T20:00:00Z", now, TZ).tone).toBe("soon");
    expect(shipByStatus("2026-12-12T20:00:00Z", now, TZ).text).toBe("Ship by Sat, Dec 12");
    expect(shipByStatus(null, now, TZ).tone).toBe("unknown");
  });
  it("puts cancellation requests first, then the earliest deadline", () => {
    const rows = [
      { id: "a", paidAt: "2026-12-01T00:00:00Z", shipBy: "2026-12-11T00:00:00Z" },
      { id: "b", paidAt: "2026-12-08T00:00:00Z", shipBy: "2026-12-09T23:00:00Z" },
      { id: "c", paidAt: "2026-12-08T00:00:00Z", shipBy: null, cancelRequested: true },
      { id: "d", paidAt: "2026-12-05T00:00:00Z", shipBy: null },
    ];
    expect(sortForShipping(rows).map((r) => r.id)).toEqual(["c", "d", "b", "a"]);
  });
  it("counts orders due today or late, never cancellation requests", () => {
    expect(dueTodayCount([
      { paidAt: "x", shipBy: "2026-12-09T12:00:00Z" },
      { paidAt: "x", shipBy: "2026-12-10T04:00:00Z" },
      { paidAt: "x", shipBy: "2026-12-10T04:00:00Z", cancelRequested: true },
      { paidAt: "x", shipBy: "2026-12-12T04:00:00Z" },
    ], now, TZ)).toBe(2);
  });
});
