import { describe, it, expect } from "vitest";
import { shipAlertWindow, shipAlertMessage } from "./ship-alert-server";

describe("3 PM ship-by alert", () => {
  it("fires from 3 PM to before 6 PM local time only", () => {
    expect(shipAlertWindow(Date.parse("2026-12-09T20:30:00Z"), "America/New_York")).toEqual({ due: true, date: "2026-12-09", slot: "2026-12-09" }); // 3:30 PM
    expect(shipAlertWindow(Date.parse("2026-12-09T19:30:00Z"), "America/New_York").due).toBe(false); // 2:30 PM
    expect(shipAlertWindow(Date.parse("2026-12-09T23:30:00Z"), "America/New_York").due).toBe(false); // 6:30 PM
  });
  it("says nothing when nothing is due", () => {
    expect(shipAlertMessage(0, 0)).toBeNull();
    expect(shipAlertMessage(2, 0)?.body).toBe("2 orders must ship today to stay on time");
    expect(shipAlertMessage(0, 1)?.body).toContain("asked to cancel");
  });
});
