import { describe, it, expect, vi, afterEach } from "vitest";
import { shadowRead, shouldSample, judge, outcomeDetail, outcomeMessage, _resetShadowState, type ShadowDeps, type ShadowOutcome } from "./shadow";
import { compareRecords } from "./compare";
import { readWithFallback, _resetFallbackWarnings } from "./fallback";
import { ModernApiError } from "./graphql";

afterEach(() => { vi.unstubAllEnvs(); _resetShadowState(); _resetFallbackWarnings(); vi.restoreAllMocks(); });

type Rec = { id: string; title: string; price: number };
const cmp = (l: Rec[], m: Rec[]) => compareRecords("t", l, m, (r) => r.id, ["title", "price"]);
const L: Rec[] = [{ id: "1", title: "Nike Hoodie", price: 34.99 }];
const SAME: Rec[] = [{ id: "1", title: "Nike Hoodie ", price: 34.990 }];
const DIFF: Rec[] = [{ id: "1", title: "Nike Hoodie", price: 30 }];

function deps(over: Partial<ShadowDeps> = {}): ShadowDeps & { logged: ShadowOutcome[] } {
  const logged: ShadowOutcome[] = [];
  return { now: () => 1_000_000, userId: () => "u1", log: async (_u, o) => { logged.push(o); }, ready: async () => false, invalidate: vi.fn(), env: {}, logged, ...over } as ShadowDeps & { logged: ShadowOutcome[] };
}

describe("shadow mode: Trading answers, the new API is only compared", () => {
  it("serves the legacy answer and logs clean when both match", async () => {
    const d = deps();
    const out = await shadowRead("GetItem", "shadow", async () => SAME, async () => L, cmp, async () => SAME, d);
    expect(out).toBe(L);
    expect(d.logged[0]).toMatchObject({ result: "clean", served: "legacy", call: "GetItem" });
  });
  it("a difference is logged with the field, the seller still gets Trading's answer", async () => {
    const d = deps();
    expect(await shadowRead("GetItem", "shadow", async () => DIFF, async () => L, cmp, async () => DIFF, d)).toBe(L);
    expect(d.logged[0].result).toBe("diff");
    expect(outcomeDetail(d.logged[0]).mismatches).toEqual([{ id: "1", field: "price", legacy: "34.99", modern: "30" }]);
    expect(outcomeMessage(d.logged[0])).toBe("GetItem: 1 difference between old and new eBay API");
    expect(d.invalidate).toHaveBeenCalledWith("u1", "GetItem");
  });
  it("a failing or crashing new API never reaches the seller", async () => {
    const d = deps();
    expect(await shadowRead("GetItem", "shadow", async () => { throw new ModernApiError("schema", "Unknown type SellerActiveListingSearchInput"); }, async () => L, cmp, async () => L, d)).toBe(L);
    expect(d.logged[0]).toMatchObject({ result: "modern_error", modernErrorKind: "schema" });
    _resetShadowState();
    const d2 = deps();
    expect(await shadowRead("GetItem", "shadow", async () => SAME, async () => L, () => { throw new Error("boom"); }, async () => L, d2)).toBe(L);
    expect(d2.logged[0].result).toBe("skipped");
  });
  it("logging failures are swallowed", async () => {
    const d = deps({ log: async () => { throw new Error("db down"); } });
    expect(await shadowRead("GetItem", "shadow", async () => SAME, async () => L, cmp, async () => L, d)).toBe(L);
  });
  it("Trading's own error still surfaces exactly as today", async () => {
    const d = deps();
    await expect(shadowRead("GetItem", "shadow", async () => SAME, async () => { throw new Error("Trading down"); }, cmp, async () => SAME, d)).rejects.toThrow("Trading down");
    expect(d.logged).toHaveLength(0);
  });
  it("a slow new API is cut off after 10 s (fake timers)", async () => {
    vi.useFakeTimers();
    const d = deps();
    const p = shadowRead("GetItem", "shadow", () => new Promise<Rec[]>(() => {}), async () => L, cmp, async () => L, d);
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await p).toBe(L);
    expect(d.logged[0]).toMatchObject({ result: "modern_error" });
    vi.useRealTimers();
  });
  it("samples at most once per interval per call and seller; un-sampled calls are legacy only", async () => {
    const modern = vi.fn(async () => SAME);
    const d = deps();
    await shadowRead("GetItem", "shadow", modern, async () => L, cmp, async () => L, d);
    await shadowRead("GetItem", "shadow", modern, async () => L, cmp, async () => L, d);
    expect(modern).toHaveBeenCalledTimes(1);
    expect(shouldSample("GetItem", "u2", 1_000_000, {})).toBe(true); // other seller
    expect(shouldSample("GetStore", "u1", 1_000_000, {})).toBe(true); // other call
    expect(shouldSample("GetItem", "u1", 1_000_000 + 121_000, {})).toBe(true);
    expect(shouldSample("GetItem", "u9", 0, { EBAY_SHADOW_INTERVAL_SEC: "0" }) && shouldSample("GetItem", "u9", 0, { EBAY_SHADOW_INTERVAL_SEC: "0" })).toBe(true);
  });
  it("missing permission backs off for 30 min (no flood before the reconnect)", async () => {
    const d = deps({ env: { EBAY_SHADOW_INTERVAL_SEC: "0" } });
    await shadowRead("GetItem", "shadow", async () => { throw new ModernApiError("scope", "insufficient scope"); }, async () => L, cmp, async () => L, d);
    expect(shouldSample("GetItem", "u1", 1_000_000 + 60_000, { EBAY_SHADOW_INTERVAL_SEC: "0" })).toBe(false);
    expect(shouldSample("GetItem", "u1", 1_000_000 + 31 * 60_000, { EBAY_SHADOW_INTERVAL_SEC: "0" })).toBe(true);
  });
  it("no comparator = no comparison", async () => {
    const modern = vi.fn(async () => SAME);
    expect(await shadowRead("GetItem", "shadow", modern, async () => L, undefined, async () => L, deps())).toBe(L);
    expect(modern).not.toHaveBeenCalled();
  });
});

describe("auto mode: the new API answers only after it has matched", () => {
  it("not ready yet = Trading answers", async () => {
    const d = deps({ ready: async () => false });
    expect(await shadowRead("GetItem", "auto", async () => SAME, async () => L, cmp, async () => SAME, d)).toBe(L);
  });
  it("ready = the new API answers (and is still compared)", async () => {
    const d = deps({ ready: async () => true });
    expect(await shadowRead("GetItem", "auto", async () => SAME, async () => L, cmp, async () => SAME, d)).toBe(SAME);
    expect(d.logged[0]).toMatchObject({ served: "modern", result: "clean" });
  });
  it("ready but a difference shows up = Trading's answer, and readiness is dropped", async () => {
    const d = deps({ ready: async () => true });
    expect(await shadowRead("GetItem", "auto", async () => DIFF, async () => L, cmp, async () => DIFF, d)).toBe(L);
    expect(d.logged[0]).toMatchObject({ served: "legacy", result: "diff" });
    expect(d.invalidate).toHaveBeenCalled();
  });
  it("ready, un-sampled = modern with Trading fallback", async () => {
    const d = deps({ ready: async () => true });
    await shadowRead("GetItem", "auto", async () => SAME, async () => L, cmp, async () => SAME, d); // takes the sample
    const fb = vi.fn(async () => SAME);
    expect(await shadowRead("GetItem", "auto", async () => SAME, async () => L, cmp, fb, d)).toBe(SAME);
    expect(fb).toHaveBeenCalled();
  });
});

describe("readWithFallback routes by EBAY_API_MODE", () => {
  it("shadow via env: legacy answer", async () => {
    vi.stubEnv("EBAY_API_MODE", "shadow");
    const d = deps();
    expect(await readWithFallback("GetItem", async () => DIFF, async () => L, Date.parse("2026-12-02T00:00:00Z"), { compare: cmp, deps: d })).toBe(L);
    expect(d.logged[0].result).toBe("diff");
  });
  it("after eBay's shutdown, shadow/auto use the new API", async () => {
    vi.stubEnv("EBAY_API_MODE", "shadow");
    expect(await readWithFallback("GetItem", async () => SAME, async () => L, Date.parse("2027-07-01T00:00:00Z"), { compare: cmp, deps: deps() })).toBe(SAME);
  });
  it("legacy (unset) never touches the new API", async () => {
    const modern = vi.fn(async () => SAME);
    expect(await readWithFallback("GetItem", modern, async () => L, Date.now(), { compare: cmp, deps: deps() })).toBe(L);
    expect(modern).not.toHaveBeenCalled();
  });
});

describe("judge", () => {
  it("not comparable = skipped", () => {
    expect(judge(() => null, L, { ok: true, value: SAME, ms: 1 }).result).toBe("skipped");
  });
});

describe("shadow never slows the seller down", () => {
  it("with after(): Trading's answer returns at once, the comparison runs afterwards", async () => {
    let later: (() => Promise<void>) | null = null;
    const logged: unknown[] = [];
    const d = { now: () => 1_000_000, userId: () => "u1", log: async (_u: string, o: unknown) => { logged.push(o); }, ready: async () => false, invalidate: () => {}, env: {}, defer: (fn: () => Promise<void>) => { later = fn; return true; } };
    let resolveModern: (v: Array<{ id: string; title: string; price: number }>) => void = () => {};
    const modern = () => new Promise<Array<{ id: string; title: string; price: number }>>((r) => { resolveModern = r; });
    const out = await shadowRead("GetItem", "shadow", modern, async () => L, cmp, async () => L, d);
    expect(out).toBe(L);
    expect(logged).toHaveLength(0);
    resolveModern(DIFF);
    await later!();
    expect(logged[0]).toMatchObject({ result: "diff", served: "legacy" });
  });
});
