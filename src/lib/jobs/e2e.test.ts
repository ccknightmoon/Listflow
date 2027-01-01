// End to end with mocked AI (OpenAI) and eBay: photos -> background group
// job -> analyze jobs (real Pass A/B enrichment code) -> drafts with Ready
// status -> "List all Ready" publish jobs -> listed. Also crash/retry cases:
// nothing is analyzed, drafted or published twice.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { passBAnswer } from "@/test/pass-b";

const { ai } = vi.hoisted(() => ({ ai: vi.fn() }));
vi.mock("@/lib/openai-request", () => ({ openAIPost: (...a: unknown[]) => ai(...a) }));

const TEES = { id: "15687", path: "Clothing, Shoes & Accessories > Men > Men's Clothing > Shirts > T-Shirts" };
vi.mock("@/lib/ebay-inventory", async (orig) => ({
  ...(await orig<typeof import("@/lib/ebay-inventory")>()),
  inventoryRequest: async (_m: string, path: string) => {
    if (path.includes("get_category_suggestions")) {
      const parts = TEES.path.split(" > ");
      return {
        status: 200,
        data: { categorySuggestions: [{ category: { categoryId: TEES.id, categoryName: parts[parts.length - 1] }, categoryTreeNodeAncestors: parts.slice(0, -1).reverse().map((n, i, arr) => ({ categoryName: n, categoryTreeNodeLevel: arr.length - i })) }] },
      };
    }
    return { status: 404, data: {} };
  },
}));
vi.mock("@/lib/ebay-aspects", async (orig) => {
  const real = await orig<typeof import("@/lib/ebay-aspects")>();
  const { parseAspectDefs } = await import("@/lib/item-specifics");
  const d = (name: string, o: { req?: boolean; sel?: boolean; values?: string[] } = {}) => ({
    localizedAspectName: name,
    aspectConstraint: { aspectRequired: !!o.req, aspectUsage: o.req ? "REQUIRED" : "RECOMMENDED", aspectMode: o.sel ? "SELECTION_ONLY" : "FREE_TEXT", itemToAspectCardinality: "SINGLE" },
    aspectValues: (o.values ?? []).map((v) => ({ localizedValue: v })),
  });
  const defs = [d("Brand", { req: true }), d("Size", { req: true }), d("Department", { req: true, sel: true, values: ["Men", "Women"] }), d("Type", { req: true, sel: true, values: ["T-Shirt"] }), d("Color")];
  return { ...real, fetchAspectDefs: async () => parseAspectDefs({ aspects: defs }), fetchAllowedConditions: async () => null };
});

import { analyzeAndEnrich } from "@/lib/analyze-core";
import { MemoryJobStore } from "./memory-store";
import { makeProcessors, REREAD_KEEP, type DraftWriter, type ProcessorDeps } from "./processors";
import { runWorker } from "./worker";

const HOST = "https://proj.supabase.co";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BATCH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const photo = (i: number) => `${HOST}/storage/v1/object/public/photos/${USER}/p${i}.jpg`;

const isVision = (body: unknown) =>
  JSON.stringify((body as { messages?: unknown }).messages ?? "").includes("image_url");

let visionCalls = 0;
let rareAnswer: unknown = { rare: "no" };
let groupCalls = 0;
beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = HOST;
  visionCalls = 0;
  groupCalls = 0;
  ai.mockReset();
  rareAnswer = { rare: "no" };
  ai.mockImplementation(async (_k: string, body: unknown) => {
    // The separate "could this be rare?" look isn't the item's read (rare-check-server.ts).
    if (JSON.stringify(body).includes("one of the FEW")) return { choices: [{ message: { content: JSON.stringify(rareAnswer) } }] };
    if (isVision(body)) {
      visionCalls++;
      return {
        choices: [{ message: { content: JSON.stringify({
          itemType: "T-Shirt", department: "Men", brand: "Hanes", size: "L", color: "Black",
          condition: "Excellent used", flaws: "", suggestedTitle: "Hanes Men's T-Shirt Size L Black Cotton Crew Neck",
          tag: { brand: "Hanes", size: "L", fiber: "100% Cotton" },
        }) } }],
      };
    }
    return passBAnswer(body, { Brand: "Hanes", Size: "L", Department: "Men", Type: "T-Shirt", Color: "Black" });
  });
});

function memoryDrafts() {
  const rows = new Map<string, Record<string, unknown>>();
  let failNextInsert = false;
  const writer: DraftWriter & { rows: typeof rows; failOnce(): void } = {
    rows,
    failOnce: () => {
      failNextInsert = true;
    },
    async findBySourceJob(jobId) {
      for (const [id, r] of rows) if (r.source_job_id === jobId) return id;
      return null;
    },
    async insert(jobId, row) {
      if (failNextInsert) {
        failNextInsert = false;
        throw new Error("connection reset");
      }
      for (const [id, r] of rows) if (r.source_job_id === jobId) return id; // unique source_job_id
      const id = `draft-${rows.size + 1}`;
      rows.set(id, { ...row, source_job_id: jobId });
      return id;
    },
    async replace(_userId, draftId, row) {
      const cur = rows.get(draftId);
      if (!cur || cur.ebay_listing_id) return false;
      const patch = { ...row };
      for (const k of REREAD_KEEP) delete patch[k];
      rows.set(draftId, { ...cur, ...patch });
      return true;
    },
  };
  return writer;
}

function fakeEbay() {
  const listings = new Map<string, string>();
  let publishCalls = 0;
  return {
    listings,
    get calls() {
      return publishCalls;
    },
    async publish(_ctx: unknown, draftId: string) {
      publishCalls++;
      // Same guard as publish-draft.ts: an already-listed draft isn't listed again.
      const id = listings.get(draftId) ?? `1100${listings.size + 1}`;
      listings.set(draftId, id);
      return { status: 200, json: { success: true, listingId: id, url: `https://www.ebay.com/itm/${id}` } };
    },
  };
}

function setup() {
  const clock = { t: Date.parse("2026-11-18T10:00:00Z") };
  const store = new MemoryJobStore(() => clock.t);
  const drafts = memoryDrafts();
  const ebay = fakeEbay();
  const usage = { calls: 0 };
  const deps: ProcessorDeps = {
    apiKey: "sk-test",
    store,
    drafts,
    checkAiUsage: async (_u, n) => {
      usage.calls += n;
      return { allowed: true, remaining: 1000, message: "" };
    },
    analyze: analyzeAndEnrich,
    resolveImages: async (images) => images,
    price: async () => ({ suggestedPrice: 24, avgSold: 25, activeRangeLow: 10, activeRangeHigh: 40, sellOdds: "Medium", comparableSoldCount: 0, comparableActiveCount: 8, priceSource: "comps" }),
    fetchImageBase64: async () => undefined,
    ebayConnection: async (userId) => ({ userId, ebayUserId: "seller", refreshToken: "x", policies: {} }),
    publish: (ctx, draftId) => ebay.publish(ctx, draftId),
    groupChunk: async (_k, parts) => {
      groupCalls++;
      // An item every 3 photos, by the photo number in the URL.
      const groups: number[][] = [];
      parts.forEach((p, local) => {
        const n = Number(p.image_url.url.match(/p(\d+)\.jpg/)![1]);
        if (local === 0 || n % 3 === 0) groups.push([local]);
        else groups[groups.length - 1].push(local);
      });
      return { groups };
    },
  };
  const run = () =>
    runWorker({ store, processors: makeProcessors(deps), now: () => clock.t, sleep: async (ms) => { clock.t += ms; } });
  /** Runs the self-chain until it stops, like Vercel would. */
  const drain = async () => {
    let n = 0;
    let r = await run();
    while (r.shouldChain && n++ < 50) r = await run();
    return r;
  };
  return { clock, store, drafts, ebay, usage, deps, run, drain };
}

describe("background pipeline (mocked AI + eBay)", () => {
  it("groups on the server, analyzes every item into a Ready draft, then lists all Ready once", async () => {
    const { store, drafts, ebay, drain } = setup();
    const photos = Array.from({ length: 30 }, (_, i) => photo(i));
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "batch", kind: "group", input: { photoUrls: photos } }]);

    await drain();
    const analyze = store.jobs.filter((j) => j.kind === "analyze");
    expect(analyze).toHaveLength(10);
    expect(store.jobs.every((j) => j.status === "done")).toBe(true);
    expect(groupCalls).toBeGreaterThanOrEqual(2); // chunked
    expect(visionCalls).toBe(10); // exactly one analysis per item
    expect(drafts.rows.size).toBe(10);
    const first = [...drafts.rows.values()][0];
    expect(first).toMatchObject({ user_id: USER, title: expect.stringContaining("Hanes"), suggested_price: 24, shipping_mode: "calculated" });
    expect((first.photo_urls as string[]).length).toBe(3);
    expect(analyze.map((j) => (j.result as { reasons?: string[] }).reasons)).toEqual(analyze.map(() => []));
    expect(analyze.every((j) => (j.result as { ready?: boolean }).ready === true)).toBe(true);

    // "List all Ready" -> publish jobs (enqueued twice: still one job each).
    const publish = analyze.map((j) => ({ user_id: USER, batch_id: BATCH, item_key: j.draft_id!, kind: "publish" as const, input: { draftId: j.draft_id } }));
    await store.enqueue(publish);
    await store.enqueue(publish);
    await drain();
    expect(ebay.listings.size).toBe(10);
    expect(ebay.calls).toBe(10);
    expect(store.jobs.filter((j) => j.kind === "publish").every((j) => j.status === "done" && (j.result as { url?: string }).url)).toBe(true);
  });

  it("could be rare: the item waits for the seller with the reason, its price untouched", async () => {
    rareAnswer = { rare: "yes", why: "Original 1998 DMX tour shirt", check: "the copyright line", low: 150, search: "DMX 1998 tour shirt" };
    const { store, drafts, drain } = setup();
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "0", kind: "analyze", input: { photoUrls: [photo(0), photo(1)] } }]);
    await drain();
    const result = store.jobs[0].result as { ready: boolean; reasons: string[]; card: { analysis: { rare?: { search: string } } } };
    expect(result.ready).toBe(false);
    expect(result.reasons).toContain("Could be rare: Original 1998 DMX tour shirt. Copies may sell for $150 or more. Check: the copyright line.");
    expect(result.card.analysis.rare?.search).toBe("DMX 1998 tour shirt");
    expect([...drafts.rows.values()][0]).toMatchObject({ suggested_price: 24 });
  });

  it("a crash after the AI step doesn't pay for the AI again, and never makes two drafts", async () => {
    const { store, drafts, clock, drain, usage } = setup();
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "0", kind: "analyze", input: { photoUrls: [photo(0), photo(1)] } }]);
    drafts.failOnce(); // saving the draft fails the first time
    await drain();
    if (store.jobs[0].status !== "done") {
      clock.t += 60_000;
      await drain();
    }
    expect(store.jobs[0].status).toBe("done");
    expect(visionCalls).toBe(1);
    expect(usage.calls).toBe(1);
    expect(drafts.rows.size).toBe(1);
  });

  it("a finished item says which photo is its tag and which is its SKU (review card, Dec 23)", async () => {
    const { store, drain, deps } = setup();
    const read = deps.analyze;
    deps.analyze = async (...a) => { const r = await read(...a); return { ...r, enriched: { ...r.enriched, tagPhotos: [1] } }; };
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "0", kind: "analyze", input: { photoUrls: [photo(0), photo(1)], skuPhoto: photo(2) } }]);
    await drain();
    expect(store.jobs[0].result).toMatchObject({ tagPhoto: photo(1), skuPhoto: photo(2) });
  });

  it("a worker that dies mid-job: the lease expires, the job is picked up again, still one draft", async () => {
    const { store, drafts, clock, drain, deps } = setup();
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "0", kind: "analyze", input: { photoUrls: [photo(0)] } }]);
    // Simulate: claimed, analyzed and drafted, then the function was killed before settling.
    const [j] = await store.claim({ kinds: ["analyze"], limit: 1, perUserLimit: 6, leaseSeconds: 90 });
    await makeProcessors(deps).analyze(j, { checkpoint: (r) => store.checkpoint(j, r), deadline: clock.t + 45_000, now: () => clock.t });
    expect(drafts.rows.size).toBe(1);
    clock.t += 91_000;
    await drain();
    expect(store.jobs[0]).toMatchObject({ status: "done", attempts: 2 });
    expect(drafts.rows.size).toBe(1);
    expect(visionCalls).toBe(1);
  });

  it("dead-letters after 3 failed attempts (Needs a look), and waits out the daily AI limit", async () => {
    const { store, drain, deps, clock } = setup();
    deps.analyze = async () => {
      throw new Error("OpenAI 500");
    };
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "0", kind: "analyze", input: { photoUrls: [photo(0)] } }]);
    for (let i = 0; i < 5; i++) {
      await drain();
      clock.t += 120_000;
    }
    expect(store.jobs[0]).toMatchObject({ status: "dead", attempts: 3 });

    deps.checkAiUsage = async () => ({ allowed: false, remaining: 0, reason: "day", message: "You've reached today's AI safety limit (600 calls). It resets at midnight UTC." });
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "1", kind: "analyze", input: { photoUrls: [photo(1)] } }]);
    await drain();
    // Dec 23: it waits for the reset instead of failing, with no attempt used, then finishes.
    expect(store.jobs[1]).toMatchObject({ status: "queued", attempts: 0, error: expect.stringContaining("finishes by itself") });
    expect(Date.parse(store.jobs[1].run_after)).toBeGreaterThan(clock.t);

    // This month's limit, weeks away: waiting makes no sense, so it says so.
    deps.checkAiUsage = async () => ({ allowed: false, remaining: 0, message: "You've reached this month's AI usage limit. It resets on the 1st." });
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "2", kind: "analyze", input: { photoUrls: [photo(2)] } }]);
    await drain();
    expect(store.jobs[2]).toMatchObject({ status: "dead", error: expect.stringContaining("this month's AI usage limit") });
  });

  it("ignores photo URLs that aren't our own storage", async () => {
    const { store, drain } = setup();
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "0", kind: "analyze", input: { photoUrls: ["https://evil.example.com/x.jpg"] } }]);
    await drain();
    expect(store.jobs[0]).toMatchObject({ status: "dead", error: "No uploaded photos for this item." });
    expect(visionCalls).toBe(0);
  });

  it("eBay not connected → Needs a look right away (no retries)", async () => {
    const { store, drain, deps } = setup();
    deps.ebayConnection = async () => null;
    await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "d1", kind: "publish", input: { draftId: "d1" } }]);
    await drain();
    expect(store.jobs[0]).toMatchObject({ status: "dead", attempts: 1 });
  });

  describe("SKU cards on the server (shortcut / Finish without me)", () => {
    type Fp = { shot: string; type: string; colors: string[]; print: boolean; fabric: string };
    const tee: Fp = { shot: "front", type: "tee", colors: ["black"], print: true, fabric: "knit" };
    const jeans: Fp = { shot: "front", type: "jeans", colors: ["blue"], print: false, fabric: "denim" };
    const card: Fp = { shot: "card", type: "other", colors: [], print: false, fabric: "unknown" };
    // 20 photos, a card closing each item (photos 4, 9, 14, 19 -> SKUs 1001..1004).
    function cardsDeps(deps: ProcessorDeps, opts: { look?: (n: number) => Fp; failChunkWith?: number } = {}) {
      const calls = { n: 0 };
      deps.detectCards = async (_k, urls) => {
        calls.n++;
        const nums = urls.map((u) => Number(u.match(/p(\d+)\.jpg/)![1]));
        if (opts.failChunkWith !== undefined && nums.includes(opts.failChunkWith)) throw new Error("Could not read the card-finding answer.");
        const markers = nums.map((n, i) => ({ n, i })).filter(({ n }) => n % 5 === 4).map(({ n, i }) => ({ index: i, code: String(1001 + (n - 4) / 5) }));
        return { markers, fingerprints: nums.map((n) => (n % 5 === 4 ? card : (opts.look?.(n) ?? tee))) as never };
      };
      return calls;
    }

    it("splits by the cards, gives each item its SKU, never asks the look-alike grouping", async () => {
      const { store, drafts, deps, drain } = setup();
      const calls = cardsDeps(deps);
      await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "batch", kind: "group", input: { photoUrls: Array.from({ length: 20 }, (_, i) => photo(i)), cards: true } }]);
      await drain();
      expect(calls.n).toBe(2); // 15 + 5
      expect(groupCalls).toBe(0);
      const analyze = store.jobs.filter((j) => j.kind === "analyze");
      expect(analyze.map((j) => j.input.sku)).toEqual(["1001", "1002", "1003", "1004"]);
      expect(analyze.map((j) => (j.input.photoUrls as string[]).length)).toEqual([4, 4, 4, 4]);
      expect(analyze.every((j) => !j.input.checkPhotos)).toBe(true);
      expect([...drafts.rows.values()].map((r) => r.custom_sku)).toEqual(["1001", "1002", "1003", "1004"]);
    });

    it("an item that looks like two different things is held for a look (nothing moved)", async () => {
      const { store, drafts, deps, drain } = setup();
      // Item 2 (photos 5-8): two tee fronts, then two jeans fronts.
      cardsDeps(deps, { look: (n) => (n === 7 || n === 8 ? jeans : tee) });
      await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "batch", kind: "group", input: { photoUrls: Array.from({ length: 20 }, (_, i) => photo(i)), cards: true } }]);
      await drain();
      const analyze = store.jobs.filter((j) => j.kind === "analyze");
      expect(analyze.map((j) => (j.input.photoUrls as string[]).length)).toEqual([4, 4, 4, 4]);
      expect(analyze[1].input.checkPhotos).toMatch(/Item 2/);
      expect(analyze.filter((j) => j.input.checkPhotos)).toHaveLength(1);
      const held = drafts.rows.get(analyze[1].draft_id!)!;
      expect((held.item_specifics as { mixedPhotos?: boolean }).mixedPhotos).toBe(true);
      expect((analyze[1].result as { ready?: boolean; reasons?: string[] }).reasons?.[0]).toMatch(/Item 2/);
      expect((drafts.rows.get(analyze[0].draft_id!)!.item_specifics as { mixedPhotos?: boolean } | null)?.mixedPhotos).toBeFalsy();
    });

    it("an item with more photos than one item can have is split by look, every photo kept (Sel's leather jackets)", async () => {
      const { store, drafts, deps, drain } = setup();
      // 60 photos: SKU photos only at 9 and 59 -> item 2 = photos 10-58 (49 photos, ~5 jackets).
      deps.detectCards = async (_k, urls) => {
        const nums = urls.map((u) => Number(u.match(/p(\d+)\.jpg/)![1]));
        const markers = nums.map((n, i) => ({ n, i })).filter(({ n }) => n === 9 || n === 59).map(({ n, i }) => ({ index: i, code: n === 9 ? "2001" : "2002" }));
        return { markers, fingerprints: nums.map(() => tee) as never };
      };
      let lookCalls = 0;
      deps.lookChunk = async (_k, parts, context) => {
        lookCalls++;
        const nums = parts.map((p) => Number(p.image_url.url.match(/p(\d+)\.jpg/)![1]));
        // A new jacket every 10 photos (10, 20, 30, 40, 50).
        const starts = nums.map((n, i) => ({ n, i })).filter(({ n, i }) => i === 0 || (i >= context && n % 10 === 0)).map(({ i }) => i);
        return { starts, unsure: [], kinds: nums.map(() => "full" as const) };
      };
      await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "batch", kind: "group", input: { photoUrls: Array.from({ length: 60 }, (_, i) => photo(i)), cards: true } }]);
      await drain();
      expect(lookCalls).toBe(5); // 49 photos, 12 new per part
      const analyze = store.jobs.filter((j) => j.kind === "analyze");
      const sizes = analyze.map((j) => (j.input.photoUrls as string[]).length);
      expect(sizes).toEqual([9, 10, 10, 10, 10, 9]);
      const sent = analyze.flatMap((j) => j.input.photoUrls as string[]);
      for (let i = 0; i < 60; i++) if (i !== 9 && i !== 59) expect(sent).toContain(photo(i));
      expect(analyze[0].input.sku).toBe("2001");
      expect(analyze.slice(1, 5).every((j) => !j.input.sku && /add its SKU/.test(String(j.input.skuNote)))).toBe(true);
      expect(analyze[5].input.sku).toBe("2002");
      expect(drafts.rows.size).toBe(6);
      expect(store.jobs.every((j) => j.status === "done")).toBe(true);
    });

    it("empty photo files (failed uploads) are left out of the look split and the AI read, never failing the job", async () => {
      const { store, deps, drain } = setup();
      const bad = new Set([photo(20), photo(21)]);
      deps.emptyPhotos = async (_u, urls) => new Set(urls.filter((u) => bad.has(u)));
      deps.lookChunk = async (_k, parts, context) => {
        if (parts.some((p) => bad.has(p.image_url.url))) throw new Error("OpenAI error 400: Failed to download file. File downloaded contains no data.");
        const nums = parts.map((p) => Number(p.image_url.url.match(/p(\d+)\.jpg/)![1]));
        const starts = nums.map((n, i) => ({ n, i })).filter(({ n, i }) => i === 0 || (i >= context && n % 10 === 0)).map(({ i }) => i);
        return { starts, unsure: [], kinds: nums.map(() => "full" as const) };
      };
      const sentToAi: string[] = [];
      const analyze = deps.analyze;
      deps.analyze = (async (k: string, images: { url?: string }[], ...rest: unknown[]) => {
        sentToAi.push(...images.map((i) => i.url as string));
        return (analyze as (...a: unknown[]) => unknown)(k, images, ...rest);
      }) as never;
      await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "g0004-look", kind: "group", input: { photoUrls: Array.from({ length: 40 }, (_, i) => photo(i)), look: true, keyPrefix: "g0004r" } }]);
      await drain();
      const look = store.jobs.find((j) => j.item_key === "g0004-look")!;
      expect(look.status).toBe("done");
      const items = store.jobs.filter((j) => j.kind === "analyze");
      const kept = items.flatMap((j) => j.input.photoUrls as string[]);
      expect(kept).toHaveLength(38);
      for (const u of bad) { expect(kept).not.toContain(u); expect(sentToAi).not.toContain(u); }
      expect(items.every((j) => j.status === "done")).toBe(true);
    });

    it("Check photos re-read rewrites the same draft in place: SKU and cost kept, hold cleared, seller's order kept, never auto-lists", async () => {
      const { store, drafts, drain } = setup();
      drafts.rows.set("draft-9", { user_id: USER, title: "Old title", custom_sku: "1771", cost_basis: 3, photo_urls: [photo(1)], item_specifics: { categoryId: null, aspects: {}, measurements: [], rereading: true } });
      await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "g0004r-02", kind: "analyze", input: { photoUrls: [photo(5), photo(4), photo(6)], replaceDraftId: "draft-9", skuCards: true } }]);
      await drain();
      const j = store.jobs[0];
      expect(j.status).toBe("done");
      expect(j.draft_id).toBe("draft-9");
      expect(drafts.rows.size).toBe(1); // no second draft
      const row = drafts.rows.get("draft-9")!;
      expect(row.title).not.toBe("Old title");
      expect(row).toMatchObject({ custom_sku: "1771", cost_basis: 3, photo_urls: [photo(5), photo(4), photo(6)] });
      expect((row.item_specifics as { rereading?: boolean } | null)?.rereading).toBeUndefined();
      expect(store.jobs.filter((x) => x.kind === "publish")).toHaveLength(0);
      // A listed (or deleted) draft is never overwritten.
      drafts.rows.set("draft-8", { user_id: USER, title: "Live", ebay_listing_id: "123" });
      await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "g0004r-03", kind: "analyze", input: { photoUrls: [photo(7)], replaceDraftId: "draft-8" } }]);
      await drain();
      expect(store.jobs[1].status).toBe("dead");
      expect(drafts.rows.get("draft-8")!.title).toBe("Live");
    });

    it("a look split marks the photos it wasn't sure about on the item (amber ring on Check photos)", async () => {
      const { store, drafts, deps, drain } = setup();
      deps.lookChunk = async (_k, parts, context) => {
        const nums = parts.map((p) => Number(p.image_url.url.match(/p(\d+)\.jpg/)![1]));
        const starts = nums.map((n, i) => ({ n, i })).filter(({ n, i }) => i === 0 || (i >= context && n % 10 === 0)).map(({ i }) => i);
        const unsure = nums.map((n, i) => ({ n, i })).filter(({ n, i }) => i >= context && n === 10).map(({ i }) => i);
        return { starts, unsure, kinds: nums.map(() => "full" as const) };
      };
      await store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "g0004-look", kind: "group", input: { photoUrls: Array.from({ length: 20 }, (_, i) => photo(i)), look: true, keyPrefix: "g0004r" } }]);
      await drain();
      const items = store.jobs.filter((j) => j.kind === "analyze");
      expect(items[1].input.unsurePhotos).toEqual([photo(10)]);
      const row = drafts.rows.get(items[1].draft_id!)!;
      expect((row.item_specifics as { unsurePhotos?: string[] }).unsurePhotos).toEqual([photo(10)]);
    });

    it("photos the card search couldn't read hold their item; no cards at all falls back to the look-alike grouping", async () => {
      const a = setup();
      cardsDeps(a.deps, { failChunkWith: 16 }); // second chunk (15-19) fails
      await a.store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "batch", kind: "group", input: { photoUrls: Array.from({ length: 20 }, (_, i) => photo(i)), cards: true } }]);
      await a.drain();
      const items = a.store.jobs.filter((j) => j.kind === "analyze");
      expect(items.length).toBeGreaterThan(0);
      expect(items[items.length - 1].input.checkPhotos).toBeTruthy();
      // Every photo still goes somewhere: none lost.
      const sent = items.flatMap((j) => j.input.photoUrls as string[]);
      for (const i of [0, 1, 2, 3, 15, 16, 17, 18, 19]) expect(sent).toContain(photo(i));

      const b = setup();
      b.deps.detectCards = async (_k, urls) => ({ markers: [], fingerprints: urls.map(() => tee) as never });
      await b.store.enqueue([{ user_id: USER, batch_id: BATCH, item_key: "batch", kind: "group", input: { photoUrls: Array.from({ length: 30 }, (_, i) => photo(i)), cards: true } }]);
      await b.drain();
      expect(groupCalls).toBeGreaterThanOrEqual(2);
      expect(b.store.jobs.filter((j) => j.kind === "analyze")).toHaveLength(10);
    });
  });
});
