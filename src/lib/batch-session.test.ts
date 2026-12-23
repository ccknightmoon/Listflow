import { describe, expect, it, vi } from "vitest";
import { backstopDecision, doneKeysOf, fromServerSnapshot, HEARTBEAT_STALE_MS, itemKey, pickNewer, toServerSnapshot, BACKSTOP_MAX_WAIT_MS, type SessionSnapshot } from "./batch-session";
import { processAnalyze, type ProcessorDeps } from "./jobs/processors";
import { applyOutcome } from "./jobs/worker";
import { MemoryJobStore } from "./jobs/memory-store";
import type { Job } from "./jobs/types";
import { checkRecovery, unfinishedCount } from "./batch-recovery";

const NOW = Date.parse("2026-12-06T22:00:00Z");
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
const iso = (ms: number) => new Date(ms).toISOString();

function snap(over: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    step: "results",
    photos: [
      { blob: new Blob(["a"]), previewUrl: "blob:x/1", url: "https://s/p0.jpg", mediaType: "image/jpeg", takenAt: 1, hash: "abc" },
      { blob: new Blob(["b"]), previewUrl: "blob:x/2", mediaType: "image/jpeg", data: "QUJD" }, // never uploaded
      { previewUrl: "blob:x/3", url: "https://s/p2.jpg", mediaType: "image/jpeg" },
    ],
    groups: [[0, 1], [2]],
    results: [{ suggestedTitle: "A" }, { pending: true }],
    customPrices: { 0: "20" },
    customSkus: {},
    draftIds: { 0: "d0" },
    ...over,
  };
}

describe("server copy of a batch", () => {
  it("leaves the photo files out and keeps their links", () => {
    const s = toServerSnapshot(snap());
    const photos = s.photos as Array<Record<string, unknown>>;
    expect(photos.every((p) => !("blob" in p) && !("data" in p))).toBe(true);
    expect(photos[0]).toMatchObject({ url: "https://s/p0.jpg", previewUrl: "https://s/p0.jpg", takenAt: 1, hash: "abc" });
    expect(photos[1].url).toBeUndefined();
    expect(JSON.stringify(s)).not.toMatch(/blob:/);
    expect(s.customPrices).toEqual({ 0: "20" });
  });
  it("on another device: drops photos that never uploaded and renumbers the groups", () => {
    const { snapshot, missingPhotos } = fromServerSnapshot(toServerSnapshot(snap()));
    expect(missingPhotos).toBe(1);
    expect(snapshot.photos).toHaveLength(2);
    expect(snapshot.groups).toEqual([[0], [1]]);
    expect((snapshot.photos as Array<{ previewUrl: string }>)[1].previewUrl).toBe("https://s/p2.jpg");
  });
  it("done keys = items the page finished (answers and errors), not ones still analysing", () => {
    expect(doneKeysOf([{ a: 1 }, { pending: true }, { error: "x" }, undefined])).toEqual(["0000", "0002"]);
    expect(itemKey(12)).toBe("0012");
  });
  it("the newer copy wins between the phone and the server", () => {
    const a = { savedAt: 10 }, b = { savedAt: 20 };
    expect(pickNewer(a, b)).toEqual({ pick: b, from: "server" });
    expect(pickNewer(b, a)).toEqual({ pick: b, from: "local" });
    expect(pickNewer(null, a).from).toBe("server");
    expect(pickNewer(a, null).from).toBe("local");
    expect(pickNewer({}, { savedAt: 1 }).from).toBe("server");
  });
  it("a batch killed before any item finished still counts as unfinished (was thrown away)", () => {
    expect(unfinishedCount([{ pending: true }, { pending: true }], {})).toBe(2);
    expect(checkRecovery(snap({ results: [{ pending: true }, { pending: true }], draftIds: {} }), [])).not.toBeNull();
  });
});

describe("analysis backstop decision", () => {
  const created = iso(NOW - 2 * 60_000);
  const alive = { closed: false, heartbeatAt: iso(NOW - 10_000), doneKeys: ["0000"] };
  it("waits while the page is alive", () => expect(backstopDecision(alive, "0001", created, NOW)).toBe("wait"));
  it("skips items the page finished", () => expect(backstopDecision(alive, "0000", created, NOW)).toBe("skip"));
  it("skips a closed (discarded / finished) batch", () => expect(backstopDecision({ ...alive, closed: true }, "0001", created, NOW)).toBe("skip"));
  it("runs when the page went quiet (phone died)", () =>
    expect(backstopDecision({ ...alive, heartbeatAt: iso(NOW - HEARTBEAT_STALE_MS - 1) }, "0001", created, NOW)).toBe("run"));
  it("a session read error waits (never double-analyses on a hiccup)", () => expect(backstopDecision(undefined, "0001", created, NOW)).toBe("wait"));
  it("no server copy: waits briefly, then runs", () => {
    expect(backstopDecision(null, "0001", iso(NOW - 60_000), NOW)).toBe("wait");
    expect(backstopDecision(null, "0001", iso(NOW - 4 * 60_000), NOW)).toBe("run");
  });
  it("never waits forever on a page left open", () =>
    expect(backstopDecision(alive, "0001", iso(NOW - BACKSTOP_MAX_WAIT_MS - 1), NOW)).toBe("skip"));
});

function job(input: Record<string, unknown>, over: Partial<Job> = {}): Job {
  return {
    id: "job-1", user_id: "u1", batch_id: "b1", item_key: "0001", kind: "analyze", status: "running", attempts: 1, max_attempts: 3,
    run_after: iso(Date.now()), locked_until: null, lease_token: "t", input, result: null, draft_id: null, error: null,
    created_at: iso(Date.now() - 2 * 60_000), updated_at: iso(Date.now()), finished_at: null, ...over,
  };
}
function deps(session: unknown, takeOver = vi.fn(async () => {})): ProcessorDeps {
  return {
    apiKey: undefined, // a run that gets past the backstop stops at "no API key"
    drafts: { findBySourceJob: async () => null, insert: async () => "x" },
    batchSession: async () => session as never,
    takeOverBackstop: takeOver,
  } as unknown as ProcessorDeps;
}
const ctx = { checkpoint: async () => true, deadline: Date.now() + 30_000, now: () => Date.now() };
const input = { photoUrls: ["https://proj.supabase.co/storage/v1/object/public/photos/u1/p.jpg"], backstop: { sessionId: "s1" } };

describe("analyze job as a backstop", () => {
  it("page alive: 'later' (no attempt used), nothing analysed", async () => {
    const out = await processAnalyze(job(input), ctx, deps({ closed: false, heartbeatAt: new Date().toISOString(), doneKeys: [] }));
    expect(out).toEqual({ type: "later", ms: 60_000 });
  });
  it("page finished the item: done, skipped", async () => {
    const out = await processAnalyze(job(input), ctx, deps({ closed: false, heartbeatAt: new Date().toISOString(), doneKeys: ["0001"] }));
    expect(out).toMatchObject({ type: "done", result: { skipped: expect.any(String) } });
  });
  it("page went quiet: takes the job over and analyses it", async () => {
    const takeOver = vi.fn(async () => {});
    const out = await processAnalyze(job(input), ctx, deps({ closed: false, heartbeatAt: new Date(Date.now() - 10 * 60_000).toISOString(), doneKeys: [] }, takeOver));
    expect(takeOver).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ type: "dead", error: expect.stringMatching(/OPENAI_API_KEY/) }); // got past the backstop
  });
  it("normal (non-backstop) jobs are untouched", async () => {
    const takeOver = vi.fn(async () => {});
    const out = await processAnalyze(job({ photoUrls: input.photoUrls }), ctx, deps(null, takeOver));
    expect(takeOver).not.toHaveBeenCalled();
    expect(out.type).toBe("dead");
  });
  it("'later' requeues without using up an attempt", async () => {
    let now = NOW;
    const store = new MemoryJobStore(() => now);
    await store.enqueue([{ user_id: "u1", batch_id: "b1", item_key: "0001", kind: "analyze", input }]);
    const [claimed] = await store.claim({ kinds: ["analyze"], limit: 1, perUserLimit: 1, leaseSeconds: 90 });
    expect(claimed.attempts).toBe(1);
    expect(await applyOutcome(store, claimed, { type: "later", ms: 60_000 }, now)).toBe("queued");
    const j = store.jobs[0];
    expect(j.status).toBe("queued");
    expect(j.attempts).toBe(0);
    expect(Date.parse(j.run_after)).toBe(NOW + 60_000);
    now += 30_000;
    expect(await store.claim({ kinds: ["analyze"], limit: 1, perUserLimit: 1, leaseSeconds: 90 })).toHaveLength(0);
  });
});

describe("server copy restore keeps SKU-card codes on the right photos (Dec 8 review)", () => {
  it("renumbers skuByPhoto with the photos when unsent photos are dropped", () => {
    const s = {
      step: "results", photos: [{ url: "a" }, { url: "b" }, {}, { url: "d" }, { url: "e" }], groups: [[0, 1], [3, 4]],
      skuByPhoto: { 1: "A1", 4: "B2", 2: "LOST" },
      skuCardInfo: { 2: { read: "LOST" }, 4: { read: "B2" } },
      results: [{ brand: "x", tagPhotoId: 2 }, { brand: "y", tagPhotoId: 4 }, { pending: true }],
    } as never;
    const { snapshot, missingPhotos } = fromServerSnapshot(s);
    expect(missingPhotos).toBe(1);
    expect(snapshot.groups).toEqual([[0, 1], [2, 3]]);
    expect((snapshot as unknown as { skuByPhoto: Record<number, string> }).skuByPhoto).toEqual({ 1: "A1", 3: "B2" });
    expect((snapshot as unknown as { skuCardInfo: unknown }).skuCardInfo).toEqual({ 3: { read: "B2" } });
    // Each item's tag photo moves with them; one that's gone isn't shown.
    expect(snapshot.results.map((r) => (r as { tagPhotoId?: number }).tagPhotoId)).toEqual([undefined, 3, undefined]);
  });
});
