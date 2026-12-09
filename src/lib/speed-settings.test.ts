import { describe, expect, it } from "vitest";
import { parseSpeedSettings, speedPatch, vacationOver } from "./speed-settings";

describe("vacation mode", () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  it("starting it pauses automations", () => {
    const r = speedPatch({ vacationUntil: day(5) });
    expect(r).toEqual({ values: { vacationUntil: day(5), automationsPaused: true } });
  });
  it("turning the pause off ends it", () => {
    expect(speedPatch({ automationsPaused: false })).toEqual({ values: { automationsPaused: false, vacationUntil: null } });
  });
  it("rejects bad or too-long dates", () => {
    expect("error" in speedPatch({ vacationUntil: "soon" })).toBe(true);
    expect("error" in speedPatch({ vacationUntil: day(-3) })).toBe(true);
    expect("error" in speedPatch({ vacationUntil: day(90) })).toBe(true);
  });
  it("is over on the return day", () => {
    expect(vacationOver({ vacationUntil: "2026-12-20" }, "2026-12-19")).toBe(false);
    expect(vacationOver({ vacationUntil: "2026-12-20" }, "2026-12-20")).toBe(true);
    expect(vacationOver({ vacationUntil: null }, "2026-12-20")).toBe(false);
    expect(parseSpeedSettings({ vacationUntil: "x" }).vacationUntil).toBeNull();
  });
});
