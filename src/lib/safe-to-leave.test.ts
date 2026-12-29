import { describe, expect, it, vi } from "vitest";
import { alreadyPicked, leaveStatus, type LeaveInput } from "./safe-to-leave";
import { groupBackstopDecision, HEARTBEAT_STALE_MS, BACKSTOP_MAX_WAIT_MS, fromServerSnapshot, keepKnownUrls, leftoverPhotos, photoIdOf, type SessionStatus } from "./batch-session";
import { bytesKeyFor } from "./batch-recovery";
import { batchesWithFinishedReads, reviewReadyMessage } from "./review-ready-server";
import { processGroup, takeOverBatch, type ProcessorDeps } from "./jobs/processors";
import type { Job } from "./jobs/types";

const HOST = "https://proj.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_URL = HOST;
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = Date.parse("2026-12-22T20:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const url = (i: number) => `${HOST}/storage/v1/object/public/photos/${USER}/p${i}.jpg`;

describe("the line that says if the app can be closed", () => {
  const base: LeaveInput = { step: "upload", total: 10, saved: 10, serverReady: false, starting: false, partial: false, pending: 0, covered: true, alerts: true };
  const safe = (o: Partial<LeaveInput>) => leaveStatus({ ...base, ...o })?.safe;
  it("never says safe while a photo is only on the phone", () => {
    for (const step of ["upload", "grouping", "review"] as const) expect(safe({ step, saved: 9, serverReady: true })).toBe(false);
  });
  it("sorting: safe only once the server has the batch", () => {
    expect(safe({ step: "grouping" })).toBe(false);
    expect(safe({ step: "grouping", serverReady: true })).toBe(true);
    expect(safe({ starting: true })).toBe(false); // about to start by itself
    expect(leaveStatus(base)?.text).toMatch(/Make drafts/);
  });
  it("reading items: safe only when every unfinished item waits on the server too", () => {
    expect(safe({ step: "results", pending: 3, covered: false })).toBe(false);
    expect(safe({ step: "results", pending: 3 })).toBe(true);
    expect(leaveStatus({ ...base, step: "results" })).toBeNull();
  });
  it("promises an alert only when this phone gets alerts", () => {
    expect(leaveStatus({ ...base, serverReady: true })?.text).toMatch(/alert/);
    expect(leaveStatus({ ...base, serverReady: true, alerts: false })?.text).not.toMatch(/alert/);
  });
  it("says nothing with no photos", () => expect(leaveStatus({ ...base, total: 0, saved: 0 })).toBeNull());
});

describe("the same photo picked again", () => {
  const have = [{ takenAt: 5000, srcSize: 100 }, { takenAt: 7123, srcSize: 200 }, { takenAt: null, srcSize: 300 }];
  it("matches on time and size, or a time with milliseconds", () => {
    expect(alreadyPicked({ takenAt: 5000, size: 100 }, have)).toBe(true);
    expect(alreadyPicked({ takenAt: 7123, size: 999 }, have)).toBe(true);
    expect(alreadyPicked({ takenAt: null, size: 300 }, have)).toBe(true);
  });
  it("two shots in the same second are two photos", () => {
    expect(alreadyPicked({ takenAt: 5000, size: 101 }, have)).toBe(false);
    expect(alreadyPicked({ takenAt: null, size: 301 }, have)).toBe(false);
  });
});

describe("each photo has its own id (look-alikes share a hash)", () => {
  const b = new Blob(["x"]);
  it("two SKU cards with the same hash keep their own bytes and links", () => {
    expect(photoIdOf({ pid: "a", hash: "h" })).toBe("a");
    expect(photoIdOf({ hash: "h" })).toBe("h");
    expect(photoIdOf({})).toBeNull();
    expect(bytesKeyFor({ pid: "a", hash: "h", blob: b }, 0)).not.toBe(bytesKeyFor({ pid: "b", hash: "h", blob: b }, 1));
    const r = keepKnownUrls([{ pid: "a", hash: "h" }, { pid: "b", hash: "h" }], [{ pid: "a", hash: "h", url: "/1" }]);
    expect(r.filled).toEqual({ a: "/1" });
    expect((r.photos[1] as { url?: string }).url).toBeUndefined();
  });
  it("reopening takes each photo's own bytes", () => {
    const b2 = new Blob(["y"]);
    const { snapshot } = fromServerSnapshot({ photos: [{ pid: "a", hash: "h" }, { pid: "b", hash: "h" }], groups: [], results: [] } as never, [{ pid: "a", hash: "h", blob: b }, { pid: "b", hash: "h", blob: b2 }]);
    expect((snapshot.photos as Array<{ blob: Blob }>).map((p) => p.blob)).toEqual([b, b2]);
  });
  it("leftovers = photos the server never got", () => {
    expect(leftoverPhotos([{ pid: "a" }, { pid: "b" }, {}], ["a"])).toEqual([{ pid: "b" }, {}]);
  });
});

describe("when the server sorts a batch by itself", () => {
  const quiet: SessionStatus = { closed: false, heartbeatAt: iso(NOW - HEARTBEAT_STALE_MS - 1), doneKeys: [], step: "grouping", serverFinish: true };
  const made = iso(NOW - 120_000);
  const decide = (o: Partial<SessionStatus>, created = made) => groupBackstopDecision({ ...quiet, ...o }, "b1", created, NOW);
  it("runs only on a quiet page that said it may", () => {
    expect(decide({})).toBe("run");
    expect(decide({ heartbeatAt: iso(NOW - 10_000) })).toBe("wait");
    expect(decide({ serverFinish: false })).toBe("wait");
    expect(groupBackstopDecision(undefined, "b1", made, NOW)).toBe("wait");
  });
  it("stands down once the seller is checking, items are being read, or the batch is closed", () => {
    expect(decide({ step: "review" })).toBe("skip");
    expect(decide({ step: "results" })).toBe("skip");
    expect(decide({ closed: true })).toBe("skip");
    expect(decide({ closed: true, takenBy: "b1" })).toBe("run"); // its own take-over, tried again after a crash
    expect(decide({ serverFinish: false }, iso(NOW - BACKSTOP_MAX_WAIT_MS - 1))).toBe("skip");
  });
});

// Two tables with the filters takeOverBatch uses, `lt` included.
function db(session: Record<string, unknown> | null, jobRow: Record<string, unknown>, hooks: { beforeClose?: () => void } = {}) {
  const tables: Record<string, Record<string, unknown>[]> = { batch_sessions: session ? [session] : [], listing_jobs: [jobRow] };
  const from = (t: string) => {
    const f: Array<(r: Record<string, unknown>) => boolean> = [];
    let patch: Record<string, unknown> | null = null, one = false;
    const q = {
      select: () => q, maybeSingle: () => ((one = true), q), update: (p: Record<string, unknown>) => ((patch = p), q),
      eq: (k: string, v: unknown) => (f.push((r) => r[k] === v), q), is: (k: string, v: unknown) => (f.push((r) => (r[k] ?? null) === v), q),
      in: (k: string, v: unknown[]) => (f.push((r) => v.includes(r[k])), q), lt: (k: string, v: string) => (f.push((r) => String(r[k]) < v), q),
      then: (res: (v: unknown) => void) => {
        if (patch?.closed_at) hooks.beforeClose?.();
        const rows = tables[t].filter((r) => f.every((x) => x(r)));
        if (patch) rows.forEach((r) => Object.assign(r, patch));
        res({ data: one ? rows[0] ?? null : rows, error: null });
      },
    };
    return q;
  };
  return { from } as never;
}
const job = (): Job => ({ id: "j1", user_id: USER, batch_id: "b1", item_key: "batch", kind: "group", status: "running", attempts: 1, max_attempts: 3, input: { photoUrls: [], backstop: { sessionId: "b1" } }, created_at: iso(NOW - 120_000) }) as unknown as Job;
const session = (o: Record<string, unknown> = {}) => ({
  id: "b1", user_id: USER, closed_at: null, step: "grouping", heartbeat_at: iso(NOW - 200_000),
  state: { serverFinish: { cards: true }, photos: [{ url: url(0), pid: "a", takenAt: 1 }, { url: url(1), pid: "b", takenAt: 2 }] }, ...o,
});

describe("taking a batch over", () => {
  it("moves every photo into the job, then closes the phone's copy with their ids", async () => {
    const s = session(), j = job();
    const input = await takeOverBatch(db(s, j as never), j, "b1", NOW);
    expect(input).toEqual({ photoUrls: [url(0), url(1)], cards: true, times: [1, 2], tookOver: true });
    expect(j.input).toEqual(input);
    expect(s.closed_at).toBeTruthy();
    expect(s.state).toEqual({ takenBy: "b1", takenIds: ["a", "b"] });
  });
  it("the page comes back at the last moment: nothing is taken", async () => {
    const s = session(), j = job();
    const input = await takeOverBatch(db(s, j as never, { beforeClose: () => { s.heartbeat_at = iso(NOW); } }), j, "b1", NOW);
    expect(input).toBeNull();
    expect(s.closed_at).toBeNull();
    expect(j.input.backstop).toBeTruthy(); // keeps waiting
  });
  it("a photo without a link, or someone else's link: nothing is taken", async () => {
    for (const bad of [{ pid: "c" }, { pid: "c", url: `${HOST}/storage/v1/object/public/photos/other/p.jpg` }]) {
      const s = session({ state: { serverFinish: { cards: true }, photos: [{ url: url(0), pid: "a" }, bad] } }), j = job();
      expect(await takeOverBatch(db(s, j as never), j, "b1", NOW)).toBeNull();
      expect(s.closed_at).toBeNull();
    }
  });
  it("crashed after closing the copy: the next try goes on with the same photos", async () => {
    const s = session({ closed_at: iso(NOW), state: { takenBy: "b1", takenIds: ["a"] } }), j = job();
    j.input = { photoUrls: [url(0)], cards: true, backstop: { sessionId: "b1" } };
    expect(await takeOverBatch(db(s, j as never), j, "b1", NOW)).toEqual({ photoUrls: [url(0)], cards: true, tookOver: true });
  });
  it("a batch the seller closed is never taken", async () => {
    const s = session({ closed_at: iso(NOW), state: {} }), j = job();
    expect(await takeOverBatch(db(s, j as never), j, "b1", NOW)).toBeNull();
  });
});

describe("the waiting sort job", () => {
  const ctx = { checkpoint: async () => true, deadline: Date.now() + 30_000, now: () => Date.now() };
  const fresh = () => ({ ...job(), created_at: iso(Date.now() - 120_000) });
  const deps = (s: Partial<SessionStatus>, take: ProcessorDeps["takeOverBatch"]) => ({ batchSession: async () => ({ closed: false, heartbeatAt: iso(Date.now()), doneKeys: [], step: "grouping", serverFinish: true, ...s }), takeOverBatch: take }) as unknown as ProcessorDeps;
  it("waits, stands down or goes on", async () => {
    const take = vi.fn(async () => ({ photoUrls: [url(0)] }));
    expect(await processGroup(fresh(), ctx, deps({}, take))).toMatchObject({ type: "later" });
    expect(await processGroup(fresh(), ctx, deps({ step: "results" }, take))).toMatchObject({ type: "done", result: { skipped: expect.any(String) } });
    expect(take).not.toHaveBeenCalled();
    const quiet = { heartbeatAt: iso(Date.now() - 600_000) };
    expect(await processGroup(fresh(), ctx, deps(quiet, async () => null))).toMatchObject({ type: "later" });
    expect(await processGroup(fresh(), ctx, deps(quiet, take))).toMatchObject({ type: "dead", error: expect.stringMatching(/OPENAI/) }); // got past the wait
    expect(take).toHaveBeenCalledTimes(1);
  });
});

describe("alert when a batch stopped for good", () => {
  it("counts a dead sort or read, and says the photos are safe", () => {
    expect(batchesWithFinishedReads([{ kind: "group", outcome: "dead", userId: "u", batchId: "b" }, { kind: "group", outcome: "done", userId: "u", batchId: "c" }])).toEqual([{ userId: "u", batchId: "b" }]);
    expect(reviewReadyMessage(0, "b").title).toBe("Your batch needs a look");
  });
});
