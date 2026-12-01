import { describe, it, expect } from "vitest";
import { isCallReady, cleanRunsNeeded, summarizeShadow } from "./shadow-status";

const row = (result: string, at: string) => ({ created_at: at, detail: { result } });

describe("shadow readiness", () => {
  it("needs N clean comparisons in a row (skipped ones don't count)", () => {
    const clean = Array.from({ length: 20 }, (_, i) => row("clean", `2026-12-02T00:${String(59 - i).padStart(2, "0")}:00Z`));
    expect(isCallReady(clean, 20)).toBe(true);
    expect(isCallReady(clean.slice(0, 19), 20)).toBe(false);
    expect(isCallReady([row("skipped", "x"), ...clean], 20)).toBe(true);
    expect(isCallReady([row("diff", "x"), ...clean], 20)).toBe(false);
    expect(isCallReady([row("modern_error", "x"), ...clean], 20)).toBe(false);
  });
  it("rare calls need fewer; env can override", () => {
    expect(cleanRunsNeeded("GetUser", {})).toBe(3);
    expect(cleanRunsNeeded("GetItem", {})).toBe(20);
    expect(cleanRunsNeeded("GetItem", { EBAY_SHADOW_CLEAN_RUNS: "5" })).toBe(5);
  });
  it("summary gives per-call advice for the runbook", () => {
    const s = summarizeShadow({ GetUser: [row("clean", "2026-12-02T01:00:00Z"), row("clean", "2026-12-02T02:00:00Z"), row("clean", "2026-12-02T03:00:00Z")], GetItem: [row("modern_error", "2026-12-02T01:00:00Z")] }, { EBAY_API_MODE: "shadow" });
    const user = s.find((x) => x.call === "GetUser")!;
    expect(user).toMatchObject({ ready: true, clean: 3, mode: "shadow", lastAt: "2026-12-02T03:00:00Z" });
    expect(user.advice).toContain("EBAY_API_MODE_GETUSER=modern");
    const item = s.find((x) => x.call === "GetItem")!;
    expect(item.ready).toBe(false);
    expect(item.advice).toContain("reconnect eBay");
    expect(s.some((x) => x.call === ("GetBestOffers" as never))).toBe(false); // not built
  });
});
