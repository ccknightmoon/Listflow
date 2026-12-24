import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLeftBatch, leftBatch, type LeftBatchDeps } from "./left-batch";
import type { SessionSnapshot } from "./batch-session";

const snap = (photos: unknown[], o: Partial<SessionSnapshot> = {}) => ({ step: "upload", photos, groups: [], results: [], customPrices: {}, customSkus: {}, draftIds: {}, sessionId: "s1", ...o }) as SessionSnapshot;
const P = (pid: string, url?: string) => ({ pid, ...(url ? { url } : {}) });
function make(o: Partial<LeftBatchDeps> = {}) {
  const saved: SessionSnapshot[] = [], phone: SessionSnapshot[] = [];
  const d: LeftBatchDeps = {
    snapshot: snap([P("a", "u/a"), P("b"), P("c")]), picking: false, finish: { cards: true },
    savePhone: vi.fn(async (s) => { phone.push(s); }), saveServer: vi.fn(async (s) => { saved.push(s); return true; }),
    arm: vi.fn(async () => true), upload: vi.fn(), stopUploads: vi.fn(), ...o,
  };
  return { b: createLeftBatch(d), d, saved, phone };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { leftBatch.set(null); vi.useRealTimers(); });
const urls = (s?: SessionSnapshot) => (s?.photos as Array<{ url?: string }>).map((p) => p.url);

describe("a batch left inside the app", () => {
  it("saves every link and queues the server's sorting once, after the last one", async () => {
    const { b, d, saved } = make();
    b.setUrl(1, "u/b");
    await vi.advanceTimersByTimeAsync(2500);
    expect(urls(saved.at(-1))).toEqual(["u/a", "u/b", undefined]);
    expect(saved.at(-1)!.serverFinish).toBeNull();
    expect(d.arm).not.toHaveBeenCalled();
    b.setUrl(2, "u/c");
    await vi.advanceTimersByTimeAsync(100);
    expect(urls(saved.at(-1))).toEqual(["u/a", "u/b", "u/c"]);
    expect(saved.at(-1)!.serverFinish).toEqual({ cards: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(d.arm).toHaveBeenCalledTimes(1);
  });
  it("a batch that waits for the seller is only saved, never started", async () => {
    const { b, d, saved } = make({ finish: null });
    b.setUrl(1, "x"); b.setUrl(2, "y");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(d.arm).not.toHaveBeenCalled();
    expect(saved.at(-1)!.serverFinish).toBeNull();
  });
  it("weak signal: missing photos are asked for again, a failed save is retried before arming", async () => {
    let ok = false;
    const { b, d } = make({ saveServer: vi.fn(async () => ok) });
    await vi.advanceTimersByTimeAsync(20_500);
    expect(d.upload).toHaveBeenCalledWith([1, 2]);
    b.setUrl(1, "x"); b.setUrl(2, "y");
    await vi.advanceTimersByTimeAsync(100);
    expect(d.arm).not.toHaveBeenCalled();
    ok = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(d.arm).toHaveBeenCalledTimes(1);
  });
  it("mid-pick: photos keep joining, a link that beat its photo isn't lost, nothing starts until the pick is done", async () => {
    const { b, d, saved } = make({ snapshot: snap([P("a", "u/a")], { partialPick: { ready: 1, total: 3 } }), picking: true });
    b.setUrl(1, "u/b");
    b.addPhoto(P("b"));
    await vi.advanceTimersByTimeAsync(2500);
    expect(saved.at(-1)!.partialPick).toEqual({ ready: 2, total: 3 });
    expect(d.arm).not.toHaveBeenCalled();
    b.addPhoto(P("c", "u/c"));
    b.pickDone();
    await vi.advanceTimersByTimeAsync(100);
    expect(urls(saved.at(-1))).toEqual(["u/a", "u/b", "u/c"]);
    expect(saved.at(-1)!.partialPick).toBeNull();
    expect(d.arm).toHaveBeenCalledTimes(1);
  });
  it("taken back: waits for the pick, saves to the phone, then goes quiet", async () => {
    const { b, d, phone, saved } = make({ picking: true });
    let back = false;
    void b.takeBack().then(() => { back = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(back).toBe(false);
    b.pickDone();
    await vi.advanceTimersByTimeAsync(10);
    expect(back).toBe(true);
    expect(d.stopUploads).toHaveBeenCalled();
    const n = saved.length, m = phone.length;
    b.setUrl(1, "late");
    await vi.advanceTimersByTimeAsync(60_000);
    expect([saved.length, phone.length]).toEqual([n, m]);
  });
  it("a new batch on the phone: the old one stops writing the phone's copy", async () => {
    const { b, phone, saved } = make();
    b.leavePhoneCopy();
    b.setUrl(1, "x");
    await vi.advanceTimersByTimeAsync(3000);
    expect(phone.length).toBe(0);
    expect(saved.length).toBeGreaterThan(0);
  });
  it("busy only while photos are missing; taking the batch off ends it", () => {
    const { b, d } = make();
    leftBatch.set(b);
    expect(b.busy()).toBe(true);
    b.setUrl(1, "x"); b.setUrl(2, "y");
    expect(b.busy()).toBe(false);
    leftBatch.drop("other");
    expect(leftBatch.get()).toBe(b);
    leftBatch.drop("s1");
    expect(leftBatch.get()).toBeNull();
    expect(d.stopUploads).toHaveBeenCalled();
  });
});
