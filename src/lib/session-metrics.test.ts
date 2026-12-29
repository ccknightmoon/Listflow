import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { lastWasScroll, kindsLine,
  carryAutoFix, stepsLine,
  ATTENTION_GAP_CAP_MS, correctedFields, correctedLine, newSession, parseSessionSummary, pickLastSession,
  recordInteraction, recordItemDone, reviewSnapshot, sessionLine, summarizeSession,
} from "./session-metrics";
import { logSessionSummary, lastSession, SESSION_CODE } from "./step-timing";
import { parseClientTimings, reportSession, reportTiming, _pendingSession, _pendingTimings } from "./timing-report";
import { LastSession } from "@/components/AppHealth";

describe("attention + taps per item", () => {
  it("gaps between taps count as attention, capped; credited to the card tapped", () => {
    const s = newSession(0, "sess-1");
    recordInteraction(s, 1_000, null); // first tap: no gap yet
    recordInteraction(s, 4_000, 0); // 3 s on item 0
    recordInteraction(s, 6_000, 0); // 2 s
    recordInteraction(s, 106_000, 1); // 100 s gap -> capped
    expect(s.taps).toBe(4);
    expect(s.items[0]).toMatchObject({ taps: 2, activeMs: 5_000 });
    expect(s.items[1]).toMatchObject({ taps: 1, activeMs: ATTENTION_GAP_CAP_MS });
    expect(s.activeMs).toBe(5_000 + ATTENTION_GAP_CAP_MS);
    expect(s.batchTaps).toBe(1);
  });
  it("summary: s/item and taps/item over finished items only", () => {
    const s = newSession(0, "sess-2");
    for (let t = 1; t <= 10; t++) recordInteraction(s, t * 2_000, t <= 5 ? 0 : 1);
    s.photos = 18;
    expect(recordItemDone(s, 0, "saved", [])).toMatchObject({ how: "saved" });
    expect(recordItemDone(s, 0, "listed", ["price"])).toBeNull(); // once per item
    recordItemDone(s, 1, "listed", ["price", "size"]);
    const sum = summarizeSession(s, 30_000);
    expect(sum).toMatchObject({ items: 2, listed: 2, saved: 0, taps: 10, activeMs: 18_000, msPerItem: 9_000, tapsPerItem: 5, itemsCorrected: 2, photos: 18 });
    expect(sum.corrected).toEqual({ price: 2, size: 1 });
    expect(sessionLine(sum)).toBe("9.0 s/item, 5 taps/item");
    expect(correctedLine(sum.corrected)).toBe("Price 2, Size 1");
    expect(sessionLine({ items: 0, msPerItem: null, tapsPerItem: null })).toBe("no items finished");
  });
});

describe("fields corrected (AI answer vs what was listed)", () => {
  const ai = { suggestedTitle: "Nike Tee Size L", brand: "Nike", size: "L", color: "Black", condition: "Pre-owned", itemSpecifics: { Brand: ["Nike"], Size: ["L"] }, categoryId: "15687" };
  it("only real changes count (case/space, same money, specifics key order don't)", () => {
    const a = reviewSnapshot(ai, { price: "24.99", floor: "19.99" });
    const same = reviewSnapshot({ ...ai, brand: " nike ", itemSpecifics: { Size: ["L"], Brand: ["Nike"] } }, { price: "24.990", floor: "19.99" });
    expect(correctedFields(a, same)).toEqual([]);
    const edited = reviewSnapshot({ ...ai, size: "XL", itemSpecifics: { Brand: ["Nike"], Size: ["XL"] } }, { price: "29.99", floor: "19.99" });
    expect(correctedFields(a, edited)).toEqual(["size", "price", "specifics"]);
  });
  it("blank stays blank; missing source = empty", () => {
    expect(reviewSnapshot(null)).toEqual({});
    expect(correctedFields({ flaws: "" }, { flaws: "  " })).toEqual([]);
  });
});

describe("sending + storing a session", () => {
  afterEach(() => vi.useRealTimers());
  it("server refuses junk and recomputes per-item numbers", () => {
    expect(parseSessionSummary(null)).toBeNull();
    expect(parseSessionSummary({ sessionId: "x y", items: 1, taps: 1, activeMs: 1, wallMs: 1 })).toBeNull();
    expect(parseSessionSummary({ sessionId: "abcd", items: -1, taps: 1, activeMs: 1, wallMs: 1 })).toBeNull();
    const p = parseSessionSummary({ sessionId: "abcd-1", items: 4, taps: 20, activeMs: 60_000, wallMs: 600_000, msPerItem: 1, corrected: { price: 2, bogus: 9, size: -1 } });
    expect(p).toMatchObject({ items: 4, msPerItem: 15_000, tapsPerItem: 5, corrected: { price: 2 } });
  });
  it("App health keeps the newest session, largest copy of it", () => {
    const d = (id: string, items: number, startedAt: string) => ({ sessionId: id, items, taps: items * 3, activeMs: items * 10_000, wallMs: 1, startedAt });
    const last = pickLastSession([
      { created_at: "2026-12-04T10:05:00Z", detail: d("new-1", 3, "2026-12-04T10:00:00Z") },
      { created_at: "2026-12-04T10:09:00Z", detail: d("new-1", 5, "2026-12-04T10:00:00Z") },
      { created_at: "2026-12-03T10:00:00Z", detail: d("old-1", 30, "2026-12-03T09:00:00Z") },
      { created_at: "2026-12-04T11:00:00Z", detail: d("empty", 0, "2026-12-04T11:00:00Z") },
      { created_at: "2026-12-04T11:00:00Z", detail: { junk: true } },
    ]);
    expect(last).toMatchObject({ sessionId: "new-1", items: 5, at: "2026-12-04T10:09:00Z" });
    expect(pickLastSession([])).toBeNull();
  });
  it("logs one info row timing.session; reads it back; broken log = null", async () => {
    const rows: Array<Record<string, unknown>> = [];
    const db = { from: () => ({ insert: async (r: Array<Record<string, unknown>>) => { rows.push(...r); return { error: null }; } }) };
    const s = parseSessionSummary({ sessionId: "abcd-2", items: 2, taps: 9, activeMs: 30_000, wallMs: 90_000 })!;
    expect(await logSessionSummary(db as never, "u1", s)).toBe(true);
    expect(rows[0]).toMatchObject({ code: SESSION_CODE, level: "info", source: "client" });
    expect(String(rows[0].message)).toContain("15 s/item, 4.5 taps/item");
    const chain: Record<string, unknown> = {};
    for (const k of ["select", "eq", "gte", "order"]) chain[k] = () => chain;
    chain.range = async () => ({ data: [{ created_at: "2026-12-04T10:00:00Z", detail: rows[0].detail }], error: null });
    expect(await lastSession({ from: () => chain } as never, "u1")).toMatchObject({ sessionId: "abcd-2", items: 2 });
    expect(await lastSession({ from: () => { throw new Error("no table"); } } as never, "u1")).toBeNull();
  });
  it("browser: review entries carry taps + fields; server folds them", () => {
    reportTiming("review", 12_000, true, { taps: 4, fields: ["price"] });
    expect(_pendingTimings().at(-1)).toEqual({ step: "review", ms: 12_000, ok: true, taps: 4, fields: ["price"] });
    const parsed = parseClientTimings({ entries: [
      { step: "review", ms: 10_000, taps: 4, fields: ["price", "size", "price", "nope"] },
      { step: "review", ms: 20_000, taps: 6, fields: [] },
    ] });
    expect(parsed).toEqual({ groups: [{ step: "review", avgMs: 15_000, maxMs: 20_000, count: 2, failed: 0, avgTaps: 5, corrected: { price: 1, size: 1 }, itemsCorrected: 1 }] });
  });
  it("reportSession coalesces and ignores empty sessions", () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    reportSession(summarizeSession(newSession(0, "none-1"))); // 0 items: ignored
    expect(_pendingSession()).toBeNull();
    const s = newSession(0, "abcd-3");
    recordItemDone(s, 0, "listed", []);
    reportSession(summarizeSession(s));
    reportSession(summarizeSession(s));
    vi.advanceTimersByTime(10_500);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body)).session.sessionId).toBe("abcd-3");
    vi.unstubAllGlobals();
  });
});

describe("Settings -> App health shows the last session", () => {
  it("renders s/item, taps/item and corrected fields", () => {
    const s = { ...parseSessionSummary({ sessionId: "abcd-4", items: 10, listed: 9, saved: 1, taps: 45, activeMs: 180_000, wallMs: 900_000, itemsCorrected: 3, corrected: { price: 2, size: 1 }, startedAt: "2026-12-04T10:00:00Z" })!, at: "2026-12-04T10:20:00Z" };
    const html = renderToStaticMarkup(createElement(LastSession, { s, now: Date.parse("2026-12-04T12:00:00Z") }));
    expect(html).toContain("Last session:");
    expect(html).toContain("18 s/item, 4.5 taps/item");
    expect(html).toContain("Price 2, Size 1");
    expect(html).toContain("9 listed, 1 saved for later");
    expect(renderToStaticMarkup(createElement(LastSession, { s: null }))).toContain("nothing measured yet");
  });
  it("wired: batch screen measures taps + reviews; API returns lastSession; route accepts sessions", () => {
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain('addEventListener("pointerdown", onInteract');
    expect(page).toContain('recordReviewDone(index, "listed")');
    expect(page).toContain('recordReviewDone(index, "saved")');
    expect(readFileSync("src/app/api/app-health/route.ts", "utf8")).toContain("lastSession: session");
    expect(readFileSync("src/app/api/timings/route.ts", "utf8")).toContain("parseSessionSummary");
  });
});

describe("taps by screen (Dec 23)", () => {
  it("adds up taps, time and keys per screen, survives the trip to the server, and shows per item", () => {
    const s = newSession(0, "abcd-9");
    recordInteraction(s, 0, null, { step: "photos" });
    recordInteraction(s, 4_000, 0, { step: "review" });
    recordInteraction(s, 6_000, 0, { step: "viewer" });
    recordInteraction(s, 8_000, 0, { step: "review", key: true });
    recordItemDone(s, 0, "listed", []);
    const sum = summarizeSession(s);
    expect(sum).toMatchObject({ taps: 4, keys: 1, steps: { photos: { taps: 1, ms: 0 }, review: { taps: 2, ms: 6_000 }, viewer: { taps: 1, ms: 2_000 } } });
    expect(parseSessionSummary(JSON.parse(JSON.stringify(sum)))).toMatchObject({ keys: 1, steps: sum.steps });
    expect(parseSessionSummary({ ...sum, steps: { review: { taps: "x", ms: -1 }, hack: { taps: 1, ms: 1 } } })).not.toHaveProperty("steps");
    expect(stepsLine(sum)).toBe("Review 2 taps · 6 s, Looking at photos 1 tap · 2 s, Adding photos 1 tap · 0 s");
  });
  it("Listflow's own tidying isn't a correction, the seller's edit still is", () => {
    const ai = { title: "Tee", specifics: "{a}", size: "L" };
    const carried = carryAutoFix(ai, { title: "Tee, edited", specifics: "{a}", size: "L" }, { title: "Tee, edited", specifics: "{a,b}", size: "L" });
    expect(correctedFields(carried, { title: "Tee, edited", specifics: "{a,b}", size: "L" })).toEqual(["title"]);
  });
});

describe("what review taps were for", () => {
  it("a touch that became a scroll counts as scrolling, and totals survive the trip to the server", () => {
    const s = newSession(0, "kinds-1");
    recordInteraction(s, 1000, 0, { step: "review", kind: "photos" });
    recordInteraction(s, 3000, 0, { step: "review", kind: "facts" });
    lastWasScroll(s);
    lastWasScroll(s);
    recordInteraction(s, 4000, 0, { step: "review", kind: "decide" });
    recordInteraction(s, 4500, 0, { step: "list" });
    lastWasScroll(s);
    expect(s.kinds).toEqual({ photos: { taps: 1, ms: 0 }, scroll: { taps: 1, ms: 2000 }, decide: { taps: 1, ms: 1000 } });
    expect(s.taps).toBe(4);
    recordItemDone(s, 0, "listed", []);
    const back = parseSessionSummary(JSON.parse(JSON.stringify(summarizeSession(s))))!;
    expect(back.kinds).toEqual(s.kinds);
    expect(kindsLine(back)).toMatch(/^Scrolling 1 tap · 2 s, Approve\/skip\/next 1 tap · 1 s/);
  });
});
