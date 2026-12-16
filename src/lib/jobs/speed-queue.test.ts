// Speed plan Phase 2: the server queue keeps going with the phone locked --
// hand-off on hide, SKU/floor/cost parity, auto-list after a 10-minute Undo
// window (re-checked, eBay-verified first), idle worker hops, Undo.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MemoryJobStore } from "./memory-store";
import { autoListStillOk, processPublish, scheduleAutoList, type ProcessorDeps } from "./processors";
import { nextHop, runWorker, MAX_IDLE_HOPS, KEEP_ALIVE_MS } from "./worker";
import { isAutoListJob, itemsFromJobs, statusOf } from "./items";
import { itemsToHandOff, handoffMessage } from "@/lib/handoff";
import { SPEED_DEFAULTS, AUTO_LIST_DELAY_MS } from "@/lib/speed-settings";
import type { Job } from "./types";
import type { JobRow } from "./client";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HOST = "https://proj.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_URL = HOST;
const photo = (i: number) => `${HOST}/storage/v1/object/public/photos/${USER}/p${i}.jpg`;
const job = (over: Partial<Job> = {}): Job => ({
  id: "j1", user_id: USER, batch_id: "b1", item_key: "0001", kind: "analyze", status: "running", attempts: 1, max_attempts: 3,
  run_after: new Date(0).toISOString(), locked_until: null, lease_token: "t", input: { photoUrls: [photo(1), photo(2), photo(3), photo(4)], skuCards: true }, result: null,
  draft_id: null, error: null, created_at: "", updated_at: "", finished_at: null, ...over,
});
const sureItem = {
  itemType: "T-Shirt", brand: "Hanes", size: "L", color: "Black", condition: "Excellent used", flaws: "", suggestedTitle: "Hanes Men's T-Shirt Size L Black",
  evidence: { brandFromTag: true, sizeFromTag: true }, categoryId: "15687", itemSpecifics: { Brand: ["Hanes"] }, missingRequired: [], issues: [],
  measurementsList: [{ key: "pitToPit", value: "21" }],
};
const ownPrice = { suggestedPrice: 27.99, avgSold: 0, activeRangeLow: 0, activeRangeHigh: 0, sellOdds: "High" as const, comparableSoldCount: 3, comparableActiveCount: 10, priceSource: "own" as const, ownCount: 3 };
const payload = { suggestedPrice: 27.99, bestOfferFloor: 21.99, customSku: "1001", costBasis: null };

function deps(store: MemoryJobStore, over: Partial<ProcessorDeps> = {}): ProcessorDeps {
  return {
    apiKey: "k", store, drafts: { findBySourceJob: async () => null, insert: async () => "d1" },
    checkAiUsage: async () => ({ allowed: true }) as never, analyze: vi.fn() as never, resolveImages: async (x) => x, price: async () => ownPrice,
    fetchImageBase64: async () => undefined, ebayConnection: async () => ({ userId: USER }) as never,
    publish: vi.fn(async (_c, _d, o?: { verifyOnly?: boolean }) => ({ status: 200, json: o?.verifyOnly ? { verified: true } : { success: true, listingId: "111", url: "https://ebay.com/itm/111" } })),
    groupChunk: vi.fn() as never,
    speedSettings: async () => ({ ...SPEED_DEFAULTS, autoListReady: true }),
    duplicates: async () => 0,
    draftState: async () => ({ updatedAt: "2026-12-04T10:00:00Z", listed: false }),
    env: { AUTO_LIST_ENABLED: "1" },
    ...over,
  };
}

describe("auto-list from the server queue", () => {
  it("a confident item gets ONE publish job, 10 minutes out; off by default", async () => {
    const store = new MemoryJobStore(() => 1_000_000);
    const d = deps(store);
    const r = await scheduleAutoList(job(), "d1", sureItem as never, payload, ownPrice, { ...SPEED_DEFAULTS, autoListReady: true }, d);
    expect(r.reasons).toEqual([]);
    expect(r.scheduled).toBe(true);
    const queued = (store as unknown as { jobs: Job[] }).jobs;
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ kind: "publish", item_key: "auto-d1", input: { draftId: "d1", auto: true, draftUpdatedAt: "2026-12-04T10:00:00Z" } });
    expect(Date.parse(queued[0].run_after) - Date.now()).toBeGreaterThan(AUTO_LIST_DELAY_MS - 5_000);
    // Regression (Dec 4): Batches links the job to its item (Undo shows) and a second schedule dedupes.
    const asRow = (j: Job): never => ({ ...(j as object), result: null, draft_id: null, error: null, created_at: "", updated_at: "", finished_at: null }) as never;
    const analyzeRow = { ...(asRow(job()) as object), status: "done", draft_id: "d1", result: { ready: true } } as never;
    expect(statusOf(itemsFromJobs([analyzeRow, asRow(queued[0])])[0]).label).toBe("Lists by itself soon (Undo)");
    await scheduleAutoList(job(), "d1", sureItem as never, payload, ownPrice, { ...SPEED_DEFAULTS, autoListReady: true }, d);
    expect((store as unknown as { jobs: Job[] }).jobs).toHaveLength(1);
    // Off: the Settings switch, the server switch, or "pause all".
    for (const [sp, env] of [[SPEED_DEFAULTS, { AUTO_LIST_ENABLED: "1" }], [{ ...SPEED_DEFAULTS, autoListReady: true }, {}], [{ ...SPEED_DEFAULTS, autoListReady: true, automationsPaused: true }, { AUTO_LIST_ENABLED: "1" }]] as const) {
      expect((await scheduleAutoList(job(), "d1", sureItem as never, payload, ownPrice, sp, deps(store, { env }))).scheduled).toBe(false);
    }
  });
  it("doubt keeps it a draft: duplicate, no SKU with cards, weak price", async () => {
    const store = new MemoryJobStore();
    const sp = { ...SPEED_DEFAULTS, autoListReady: true };
    expect((await scheduleAutoList(job(), "d1", sureItem as never, payload, ownPrice, sp, deps(store, { duplicates: async () => 1 }))).reasons.join()).toContain("already have");
    expect((await scheduleAutoList(job(), "d1", sureItem as never, { ...payload, customSku: undefined }, ownPrice, sp, deps(store))).reasons).toContain("No SKU");
    expect((await scheduleAutoList(job(), "d1", sureItem as never, payload, { ...ownPrice, priceSource: "comps", comparableActiveCount: 2 }, sp, deps(store))).scheduled).toBe(false);
  });
  it("after the wait: re-checked (still on, unedited, not listed), then published", async () => {
    const store = new MemoryJobStore();
    const pub = job({ kind: "publish", item_key: "auto-0001", input: { draftId: "d1", auto: true, draftUpdatedAt: "2026-12-04T10:00:00Z" } });
    const d = deps(store);
    const out = await processPublish(pub, {} as never, d);
    expect(out).toMatchObject({ type: "done", result: { listingId: "111" } });
    // No separate verify call: the real publish runs eBay's own check (Dec 8 speed).
    expect((d.publish as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[2]?.verifyOnly === true)).toEqual([false]);
    // Edited during the wait -> stands down, nothing sent.
    const d2 = deps(store, { draftState: async () => ({ updatedAt: "2026-12-04T10:05:00Z", listed: false }) });
    expect(await processPublish(pub, {} as never, d2)).toMatchObject({ type: "done", result: { skipped: expect.stringContaining("edited") } });
    expect(d2.publish).not.toHaveBeenCalled();
    // eBay's check fails -> not listed.
    const d3 = deps(store, { publish: vi.fn(async () => ({ status: 400, json: { error: "Size isn't valid" } })) });
    expect(await processPublish(pub, {} as never, d3)).toMatchObject({ type: "dead", error: "Not auto-listed: Size isn't valid" });
    expect(await autoListStillOk(pub, "d1", deps(store, { env: {} }))).toBe("Auto-list was turned off");
    expect(await autoListStillOk(pub, "d1", deps(store, { draftState: async () => ({ updatedAt: null, listed: true }) }))).toBe("Already listed");
  });
});

describe("worker keeps the chain alive for the Undo window (phone can be off)", () => {
  it("idle hop waits instead of spinning; nextHop counts and caps", async () => {
    let t = 0;
    const store = new MemoryJobStore(() => t);
    await store.enqueue([{ user_id: USER, batch_id: "b", item_key: "auto-x", kind: "publish", input: { draftId: "x" }, run_after: new Date(9 * 60_000).toISOString() }]);
    const slept: number[] = [];
    const r = await runWorker({ store, processors: {} as never, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; }, keepAliveMs: KEEP_ALIVE_MS, budgetMs: 45_000, minRoundMs: 25_000 });
    expect(r).toMatchObject({ processed: 0, waitingForLater: true });
    expect(slept[0]).toBe(20_000);
    expect(nextHop(r, 3)).toBe(4);
    expect(nextHop(r, MAX_IDLE_HOPS)).toBeNull();
    expect(nextHop({ shouldChain: true, processed: 2 }, 9)).toBe(0);
    expect(nextHop({ shouldChain: false, processed: 0 }, 0)).toBeNull();
    expect(MAX_IDLE_HOPS * 20_000).toBeGreaterThan(AUTO_LIST_DELAY_MS);
  });
});

describe("Batches + hand-off", () => {
  const row = (o: Partial<JobRow>): JobRow => ({ id: "x", batch_id: "b", item_key: "k", kind: "analyze", status: "done", attempts: 0, max_attempts: 3, result: { ready: true }, draft_id: "d1", error: null, created_at: "", updated_at: "", ...o });
  it("auto-list jobs show as 'Lists by itself soon (Undo)'; a real publish job wins", () => {
    const a = row({});
    const auto = row({ id: "p", kind: "publish", item_key: "auto-d1", status: "queued", draft_id: null });
    expect(isAutoListJob(auto)).toBe(true);
    const [it] = itemsFromJobs([a, auto]);
    expect(statusOf(it).label).toBe("Lists by itself soon (Undo)");
    expect(statusOf(itemsFromJobs([a, { ...auto, status: "canceled" }])[0]).label).toBe("Ready (auto-list undone)");
    expect(itemsFromJobs([a, auto, row({ id: "q", kind: "publish", item_key: "d1", status: "done" })])[0].publish?.id).toBe("q");
  });
  it("only items still analysing with every photo uploaded go to the server", () => {
    const results = [{ pending: true }, { pending: true }, { pending: false }, { pending: true, error: "x" }, { pending: true }];
    const groups = [[0, 1], [2, 3], [4], [5], [6]];
    const url = (i: number) => (i === 3 ? undefined : `u${i}`);
    const out = itemsToHandOff(results, groups, url, (i) => (i === 0 ? "1001" : undefined), new Set([4]));
    expect(out).toEqual([{ i: 0, key: "0000", photoUrls: ["u0", "u1"], sku: "1001" }]);
    expect(handoffMessage(2)).toContain("2 items were still being analysed");
  });
  it("wired: page hands off on hide, server publishing by default, Undo cancels the server job", () => {
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain("handoffOnHide.current?.()");
    expect(page).toContain("beaconEnqueue(batchId");
    expect(page).toContain("let viaServer = bgAvailable === true;");
    expect(page).toContain("await handToServer(idx, draftId, when);"); // each item as soon as it's prepared
    expect(page).toContain("void cancelServerBatch(sb)");
    expect(readFileSync("src/app/api/jobs/action/route.ts", "utf8")).toContain('body.action === "undo"');
    expect(readFileSync("src/app/api/jobs/worker/route.ts", "utf8")).toContain("keepAliveMs: KEEP_ALIVE_MS");
  });
});

describe("server analysis matches the phone (SKU, floor %, default cost)", () => {
  it("draft gets the card's SKU, the 80% floor and the type's default cost", async () => {
    const { processAnalyze } = await import("./processors");
    const store = new MemoryJobStore();
    const inserted: Record<string, unknown>[] = [];
    const d = deps(store, {
      analyze: (async () => ({ enriched: sureItem, timings: {} })) as never,
      drafts: { findBySourceJob: async () => null, insert: async (_j, row) => { inserted.push(row); return "d9"; } },
      speedSettings: async () => ({ ...SPEED_DEFAULTS, defaultCosts: { "t-shirt": 3 } }),
      ownSummary: async () => ({ count: 3, low: 25, high: 32, median: 28, avgDaysToSell: 10, matches: [] }),
    });
    const ctx = { checkpoint: async () => true, deadline: Date.now() + 60_000, now: () => Date.now() };
    const out = await processAnalyze(job({ input: { photoUrls: [photo(1), photo(2)], sku: "1001" } }), ctx, d);
    expect(out).toMatchObject({ type: "done", draftId: "d9" });
    expect(inserted[0]).toMatchObject({ custom_sku: "1001", suggested_price: 27.99, best_offer_floor: 21.99, cost_basis: 3 });
  });

  it("a SKU already used elsewhere: saved without it, with a note (never lost)", async () => {
    const { processAnalyze } = await import("./processors");
    const store = new MemoryJobStore();
    const inserted: Record<string, unknown>[] = [];
    const d = deps(store, {
      analyze: (async () => ({ enriched: sureItem, timings: {} })) as never,
      drafts: {
        findBySourceJob: async () => null,
        insert: async (_j, row) => {
          inserted.push(row);
          if (row.custom_sku) throw new Error('duplicate key value violates unique constraint "drafts_user_id_custom_sku_key"');
          return "d10";
        },
      },
      speedSettings: async () => SPEED_DEFAULTS,
    });
    const ctx = { checkpoint: async () => true, deadline: Date.now() + 60_000, now: () => Date.now() };
    const out = await processAnalyze(job({ input: { photoUrls: [photo(1), photo(2)], sku: "1001" } }), ctx, d);
    expect(out).toMatchObject({ type: "done", draftId: "d10" });
    expect(inserted[1].custom_sku).toBeUndefined();
    expect((out as unknown as { result: { reasons: string[] } }).result.reasons[0]).toMatch(/SKU 1001 is already used/);
  });
});

describe("one idle keeper at a time (Dec 4: every kick used to idle in parallel for 15 min)", () => {
  it("a second chain stops instead of sleeping when the keeper slot is taken; the holder renews", async () => {
    const { redisKeeper } = await import("./keeper");
    const kv = new Map<string, string>();
    const fake = {
      set: async (k: string, v: string, o?: { nx?: boolean }) => { if (o?.nx && kv.has(k)) return null; kv.set(k, v); return "OK"; },
      get: async (k: string) => kv.get(k) ?? null,
    };
    const lock = redisKeeper(fake as never);
    expect(await lock.acquire("a", 45_000)).toBe(true);
    expect(await lock.acquire("b", 45_000)).toBe(false);
    expect(await lock.acquire("a", 45_000)).toBe(true); // renew
    let t = 0;
    const store = new MemoryJobStore(() => t);
    await store.enqueue([{ user_id: USER, batch_id: "b", item_key: "auto-x", kind: "publish", input: { draftId: "x" }, run_after: new Date(9 * 60_000).toISOString() }]);
    const slept: number[] = [];
    const r = await runWorker({ store, processors: {} as never, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; }, keepAliveMs: KEEP_ALIVE_MS, mayIdle: () => lock.acquire("b", 45_000) });
    expect(slept).toEqual([]);
    expect(r.waitingForLater).toBeFalsy();
    expect(nextHop(r, 0)).toBeNull();
    // Postgres keeper (migration 055): true/false from the function; not migrated = fail open.
    const { pgKeeper } = await import("./keeper");
    expect(await pgKeeper({ rpc: async () => ({ data: false, error: null }) }).acquire("x", 1)).toBe(false);
    expect(await pgKeeper({ rpc: async () => ({ data: true, error: null }) }).acquire("x", 1)).toBe(true);
    expect(await pgKeeper({ rpc: async () => ({ data: null, error: { code: "PGRST202" } }) }).acquire("x", 1)).toBe(true);
    // Redis down: fail open (never stall a listing).
    const broken = redisKeeper({ set: async () => { throw new Error("down"); }, get: async () => null } as never);
    expect(await broken.acquire("z", 1)).toBe(true);
  });
});

describe("hand-off beacons stay under the browser's 64 KB cap (Dec 4: one big beacon was silently dropped)", () => {
  it("splits into chunks under the cap and reports only what the browser took", async () => {
    const { beaconChunks, beaconEnqueue, BEACON_MAX_BYTES } = await import("./client");
    const url = "/api/photos/6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61/drafts/b1k2j3-0001.jpg";
    const items = Array.from({ length: 120 }, (_, i) => ({ key: String(i).padStart(4, "0"), photoUrls: Array(9).fill(url), sku: String(2000 + i) }));
    const wrap = (c: unknown[]) => JSON.stringify({ batchId: "00000000-0000-4000-8000-000000000000", items: c });
    const chunks = beaconChunks(items, wrap);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.flat().length).toBe(120);
    for (const c of chunks) expect(new TextEncoder().encode(wrap(c)).length).toBeLessThanOrEqual(BEACON_MAX_BYTES);
    // The browser accepts the first two beacons only: the rest stay on the phone.
    let n = 0;
    vi.stubGlobal("navigator", { sendBeacon: () => ++n <= 2 });
    vi.stubGlobal("fetch", () => { throw new Error("no keepalive room"); });
    const sent = beaconEnqueue("00000000-0000-4000-8000-000000000000", items);
    expect(sent).toEqual(chunks.slice(0, 2).flat().map((i) => i.key));
    vi.unstubAllGlobals();
  });
});

describe("publish: eBay's call limit waits instead of failing (Dec 8 review)", () => {
  it("error 518 / 'usage limit' on a 400 retries as rate-limited; other 400s stop", async () => {
    const store = new MemoryJobStore();
    const pub = job({ kind: "publish", item_key: "p1", input: { draftId: "d1" } });
    const limited = deps(store, { publish: vi.fn(async () => ({ status: 400, json: { error: "eBay error 518: Call usage limit has been reached." } })) });
    expect(await processPublish(pub, {} as never, limited)).toMatchObject({ type: "retry", rateLimited: true });
    const thrown = deps(store, { publish: vi.fn(async () => { throw "429 Too Many Requests"; }) });
    expect(await processPublish(pub, {} as never, thrown)).toMatchObject({ type: "retry", rateLimited: true, error: "429 Too Many Requests" });
    const bad = deps(store, { publish: vi.fn(async () => ({ status: 400, json: { error: "Add a price first." } })) });
    expect(await processPublish(pub, {} as never, bad)).toMatchObject({ type: "dead", error: "Add a price first." });
  });
});


describe("a batch goes on eBay in SKU order (Dec 15)", () => {
  it("handed over out of order, even with an earlier one on a retry wait: lists 20, 21, 22, 23, then no SKU", async () => {
    let clock = Date.parse("2026-12-15T20:00:00Z");
    const store = new MemoryJobStore(() => clock);
    const sku: Record<string, string | null> = { d20: "20", d21: "21", d22: "22", d23: "23", dx: null };
    const order = ["d22", "dx", "d20", "d23", "d21"];
    await store.enqueue(order.map((id) => ({ user_id: USER, batch_id: "b1", item_key: id, kind: "publish" as const, input: { draftId: id } })));
    const jobs = (store as unknown as { jobs: Job[] }).jobs;
    // 20 is still waiting out a retry when the run starts.
    jobs.find((j) => j.item_key === "d20")!.run_after = new Date(clock + 15_000).toISOString();
    const listed: string[] = [];
    let failedOnce = false;
    const d = deps(store, {
      publish: vi.fn(async (_c, draftId: string) => {
        if (draftId === "d21" && !failedOnce) { failedOnce = true; throw new Error("Network blip"); }
        listed.push(draftId);
        return { status: 200, json: { success: true, listingId: draftId } };
      }),
      publishLine: async (job, draftId) => ({
        selfSku: sku[draftId],
        others: jobs.filter((j) => j.id !== job.id && j.batch_id === job.batch_id && (j.status === "queued" || j.status === "running"))
          .map((j) => ({ sku: sku[j.input.draftId as string], dueAt: j.status === "running" ? clock : Date.parse(j.run_after) })),
      }),
    });
    const realNow = Date.now;
    Date.now = () => clock;
    try {
      for (let round = 0; round < 40 && listed.length < 5; round++) {
        await runWorker({ store, processors: { publish: (j: Job, c: never) => processPublish(j, c, d) } as never, now: () => clock, sleep: async (ms) => { clock += ms; }, budgetMs: 45_000, minRoundMs: 1 });
        clock += 5_000;
      }
    } finally { Date.now = realNow; }
    expect(listed).toEqual(["d20", "d21", "d22", "d23", "dx"]);
  });
});
