import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { summarizeTimings, logStepTiming, withStepTiming, fmtDuration, TIMING_STEPS } from "./step-timing";
import { parseClientTimings, reportTiming, _pendingTimings } from "./timing-report";
import { StepTimings } from "@/components/AppHealth";

function fakeDb() {
  const rows: Array<Record<string, unknown>> = [];
  return { rows, from: () => ({ insert: async (r: Array<Record<string, unknown>>) => { rows.push(...r); return { error: null }; } }) } as never as { rows: Array<Record<string, unknown>>; from: () => unknown };
}

describe("recording step durations in app_events", () => {
  it("one info row per step, code timing.<step>, ms in detail", async () => {
    const db = fakeDb();
    expect(await logStepTiming(db as never, "u1", "ai_fill", 8421.6, { photos: 6 })).toBe(true);
    expect(db.rows[0]).toMatchObject({ user_id: "u1", source: "server", level: "info", code: "timing.ai_fill", message: "AI fill (per item): 8.4s", detail: { ms: 8422, photos: 6 } });
  });
  it("junk durations are ignored, and a broken log never throws", async () => {
    const db = fakeDb();
    expect(await logStepTiming(db as never, "u1", "publish", -5)).toBe(false);
    expect(await logStepTiming(db as never, "u1", "publish", Infinity)).toBe(false);
    const broken = { from: () => { throw new Error("no table"); } };
    expect(await logStepTiming(broken as never, "u1", "publish", 100)).toBe(false);
  });
  it("withStepTiming records success and failure", async () => {
    const db = fakeDb();
    expect(await withStepTiming(db as never, "u1", "grouping", async () => 42, () => ({ photos: 30 }))).toBe(42);
    await expect(withStepTiming(db as never, "u1", "grouping", async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(db.rows.map((r) => (r.detail as { ok: boolean }).ok)).toEqual([true, false]);
    expect((db.rows[0].detail as { photos: number }).photos).toBe(30);
  });
});

describe("App health averages", () => {
  const row = (step: string, ms: number, ok = true, at = "2026-12-01T10:00:00Z") => ({ code: `timing.${step}`, created_at: at, detail: { ms, ok } });
  it("average, median and slowest 10% per step; every step listed", () => {
    const s = summarizeTimings([
      row("ai_fill", 8000), row("ai_fill", 10000), row("ai_fill", 12000), row("ai_fill", 30000, false, "2026-12-01T11:00:00Z"),
      row("publish", 3000), { code: "client.crash", created_at: "x", detail: { ms: 1 } },
    ]);
    expect(s.map((x) => x.step)).toEqual([...TIMING_STEPS]);
    const fill = s.find((x) => x.step === "ai_fill")!;
    expect(fill).toMatchObject({ count: 4, avgMs: 15000, p50Ms: 10000, p90Ms: 30000, failed: 1, lastAt: "2026-12-01T11:00:00Z" });
    expect(s.find((x) => x.step === "upload")!.count).toBe(0);
  });
  it("renders the table (and plain states)", () => {
    const html = renderToStaticMarkup(createElement(StepTimings, { stats: summarizeTimings([row("ebay_check", 2500), row("publish", 4100)]) }));
    expect(html).toContain("Check with eBay");
    expect(html).toContain("2.5s");
    expect(html).toContain("Publish to eBay");
    expect(renderToStaticMarkup(createElement(StepTimings, { stats: null }))).toContain("database update 050");
    expect(renderToStaticMarkup(createElement(StepTimings, { stats: summarizeTimings([]) }))).toContain("Nothing timed");
  });
  it("fmtDuration", () => {
    expect(fmtDuration(850)).toBe("850 ms");
    expect(fmtDuration(12_300)).toBe("12.3s");
    expect(fmtDuration(125_000)).toBe("2m 05s");
    expect(fmtDuration(null)).toBe("—");
  });
});

describe("browser-measured steps (photo upload)", () => {
  it("server folds a batch into one average per step; only client steps allowed", () => {
    expect(parseClientTimings({ entries: [{ step: "upload", ms: 1000 }, { step: "upload", ms: 3000, ok: false }, { step: "upload", ms: -1 }] })).toEqual({ groups: [{ step: "upload", avgMs: 2000, maxMs: 3000, count: 2, failed: 1 }] });
    expect(parseClientTimings({ entries: [{ step: "publish", ms: 1 }] })).toEqual({ error: "unknown step" });
    expect(parseClientTimings({ entries: [] })).toHaveProperty("error");
    expect(parseClientTimings({ entries: Array(51).fill({ step: "upload", ms: 1 }) })).toHaveProperty("error");
  });
  it("reportTiming buffers (never throws)", () => {
    reportTiming("upload", 1234);
    reportTiming("publish", 1); // not a browser step: ignored
    expect(_pendingTimings()).toEqual([{ step: "upload", ms: 1234, ok: true }]);
  });
});

describe("wired into every step", () => {
  const src = (f: string) => readFileSync(f, "utf8");
  it("upload, grouping, AI fill, Check with eBay, publish", () => {
    expect(src("src/app/batch-upload/page.tsx")).toContain('reportTiming("upload"');
    expect(src("src/app/api/group-photos/route.ts")).toContain('"grouping"');
    expect(src("src/app/api/analyze-batch/route.ts")).toContain('"ai_fill"');
    expect(src("src/app/api/analyze-item/route.ts")).toContain('"ai_fill"');
    expect(src("src/lib/jobs/processors.ts")).toMatch(/logTiming\?\.\(userId, "ai_fill"/);
    expect(src("src/lib/publish-draft.ts")).toMatch(/verifyOnly === true \? "ebay_check" : "publish"/);
  });
  it("timing rows never show as problems", () => {
    expect(src("src/lib/app-events.ts")).toContain('.not("code", "like", "timing.%")');
  });
});
