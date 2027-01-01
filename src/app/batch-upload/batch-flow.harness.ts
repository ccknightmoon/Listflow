// Headless end-to-end harness for /batch-upload (speed stack hardening, Dec 4, 2026).
//
// Real WebKit/Chromium can't be installed in the build sandbox, so this drives
// the REAL page component in happy-dom with an iPhone-sized window, a fake
// server (every /api route the page calls, AI and eBay mocked) and stubs for
// what happy-dom lacks (canvas, <img> decode, IndexedDB). Photos are tiny
// fake files whose bytes say what they are ("ITEM:7:2" = item 7 photo 2,
// "CARD:1234" = a SKU card), so the fake AI / card reader can answer
// deterministically. Used by batch-flow.e2e.test.ts.
import { vi } from "vitest";
import { OUT_OF_CREDIT_MESSAGE } from "@/lib/ai-credit";
import { groupBackstopDecision, HEARTBEAT_STALE_MS, photoIdOf } from "@/lib/batch-session";

export type Call = { method: string; path: string; body: unknown; at: number };

export interface FakeServerOptions {
  /** ms each /api/analyze-batch call takes (fake AI latency). */
  analyzeMs?: number;
  /** Server queue available (/api/jobs/*). */
  queue?: boolean;
  /** Price lookups never answer (the app is closed while they run). */
  priceHang?: boolean;
  /** Changes to the price answer. */
  pricing?: Record<string, unknown>;
  /** Settings -> Listing speed. */
  speed?: Record<string, unknown>;
  /** AUTO_LIST_ENABLED=1 on the server. */
  autoListLive?: boolean;
  /** Make /api/analyze-batch return this AI result shape (merged). */
  aiExtra?: Record<string, unknown>;
  /** The first N AI reads are refused as too large (413), like Vercel over 4.5 MB. */
  tooLargeFirst?: number;
  /** The first N items analysed fail (like a rate limit); later calls work. */
  aiFailFirst?: number;
  /** The AI account is out of credit whenever this says so (given the number of reads so far). */
  noCredit?: (reads: number) => boolean;
  /** Enforce one draft per SKU like the real database (409 on a repeat). */
  uniqueSku?: boolean | "raw" | "holder" | "strict"; // strict = on every save, not only the first
  /** SKUs another live eBay listing already has. */
  liveSkus?: string[];
  /** eBay (or publish) refuses this draft: the error text, or null to take it. */
  refuse?: (draft: Record<string, unknown>, body: Record<string, unknown>) => string | null;
  /** First (thumbnail) read of a card: true code -> what the reader says. The sharp re-read gets it right. */
  misreadCards?: Record<string, string>;
  /** The fingerprint reader returns nothing (older answers / failed reads). */
  noLooks?: boolean;
  /** The first N SKU card searches fail (weak signal). */
  cardWeakOver?: number; cardFailFirst?: number;
  /** SKU card searches never answer (the phone is closed while they run). */
  cardHang?: boolean;
  /** Step-only writes of the server copy (the page claiming its batch) fail. */
  claimFails?: boolean;
}

// What each test item looks like to the fingerprint reader (photo k=0 front, 1 back, then tags).
const LOOKS = [
  { type: "tee", colors: ["red"] }, { type: "jeans", colors: ["blue"] }, { type: "sweatshirt", colors: ["green"] },
  { type: "tee", colors: ["yellow"] }, { type: "jacket", colors: ["black"] }, { type: "shorts", colors: ["pink"] },
];
function fingerprintOf(t: string) {
  const m = /^ITEM:(\d+):(\d+)/.exec(t);
  if (!m) return t.startsWith("CARD:") ? { shot: "card", type: "other", colors: [], print: false, fabric: "unknown" } : null;
  const look = LOOKS[Number(m[1]) % LOOKS.length];
  const k = Number(m[2]);
  return { shot: k === 0 ? "front" : k === 1 ? "back" : "tag", type: look.type, colors: k > 1 ? [] : look.colors, print: false, fabric: "unknown" };
}

export interface FakeJob { id: string; batch_id: string; item_key: string; kind: string; status: string; input: Record<string, unknown>; run_after?: string; result?: unknown; error?: string | null; draft_id?: string | null; attempts: number }

export function b64(s: string): string { return Buffer.from(s, "utf8").toString("base64"); }
export function unb64(s: string): string { return Buffer.from(s, "base64").toString("utf8"); }

let serverGen = 0;
export function makeServer(opts: FakeServerOptions = {}) {
  let aiFailed = 0;
  let creditReads = 0;
  let tooLarge = 0;
  let cardFailed = 0;
  const gen = ++serverGen;
  const calls: Call[] = [];
  const drafts = new Map<string, Record<string, unknown>>();
  const jobs: FakeJob[] = [];
  const ebayListings = new Map<string, string>(); // draftId -> itemId
  // No work lost (Dec 2026): batch_sessions rows (the server copy of a batch).
  const sessions = new Map<string, { state: unknown; doneKeys: string[]; heartbeatAt: number; savedAt: number | null; closed: boolean; updatedAt: number; step?: string }>();
  let ebayAddCalls = 0;
  let aiCalls = 0;
  let inflightAi = 0;
  let maxInflightAi = 0;
  let seq = 0;
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  function aiFor(images: Array<{ data?: string; url?: string }>) {
    const texts = images.map((im) => (im.data ? unb64(im.data) : decodeURIComponent(im.url ?? "").split("--").pop() ?? ""));
    const first = texts.find((t) => t.startsWith("ITEM:")) ?? "ITEM:0:0";
    const n = first.split(":")[1];
    return {
      itemType: "T-Shirt", brand: "Nike", color: "Black", size: "L", condition: "Pre-owned - Good",
      flaws: "", suggestedTitle: `Nike Graphic T-Shirt Mens Size L Black Item ${n}`, description: "Graphic tee.",
      confidence: 95, confidenceScore: 95, ebayCategoryId: "15687", itemSpecifics: { Brand: ["Nike"], Size: ["L"], Department: ["Men"], Type: ["T-Shirt"], "Size Type": ["Regular"], Color: ["Black"] },
      missingRequired: [], issues: [], invalidSpecifics: [], categoryNeedsReview: false,
      evidence: { brandFromTag: true, sizeFromTag: true },
      ...(opts.aiExtra ?? {}),
    };
  }

  async function route(method: string, path: string, body: unknown): Promise<Response> {
    const p = path.split("?")[0];
    if (p === "/api/settings/v3") return json(200, { settings: { photoEnhance: { enabled: true } } });
    if (p === "/api/settings/speed") return json(200, { settings: opts.speed ?? null, autoListLive: opts.autoListLive === true });
    if (p === "/api/settings") return json(200, { settings: { default_shipping_mode: "calculated" } });
    if (p === "/api/ai-usage") return json(200, { used: 1, limit: 3000 });
    if (p === "/api/ebay/connection-status") return json(200, { connected: true, ebayUsername: "seller" });
    if (p === "/api/ebay/specifics-refill") {
      const b = body as { kids?: string; aspects: Record<string, string[]> };
      if (!b.kids) return json(400, { error: "categoryId required" });
      const list = (name: string, values: string[]) => ({ name, mode: "SELECTION_ONLY", multi: false, required: true, recommended: true, values });
      return json(200, { categoryId: "175521", categoryPath: "Clothing, Shoes & Accessories > Kids > Boys > Boys' Clothing (Sizes 4 & Up) > Tops, Shirts & T-Shirts", categoryNeedsReview: false, itemSpecifics: { ...b.aspects, Department: [b.kids] }, missingRequired: [], issues: [], aspectDefs: [list("Size", ["S", "M", "L"]), list("Department", ["Boys", "Unisex Kids"])] });
    }
    if (p === "/api/ebay/store-categories") return json(200, { categories: [] });
    if (p === "/api/timings" || p === "/api/client-errors" || p === "/api/app-events") return json(200, { ok: true });
    if (p === "/api/detect-item-dividers") {
      const images = (body as { images: Array<{ data: string }>; read?: boolean }).images;
      const cmp = (body as { compare?: { a: number } }).compare;
      if (cmp) {
        const item = (im: { data: string }) => /ITEM:(\d+)/.exec(unb64(im.data))?.[1] ?? "?";
        const a = new Set(images.slice(0, cmp.a).map(item)), b = new Set(images.slice(cmp.a).map(item));
        return json(200, { same: a.size === 1 && b.size === 1 && [...a][0] === [...b][0], sure: true });
      }
      if ((body as { read?: boolean }).read) {
        return json(200, { cards: images.map((im, index) => ({ index, code: unb64(im.data).slice(5), sure: true })) });
      }
      if (opts.cardHang) return new Promise<Response>(() => {});
      if (images.length > (opts.cardWeakOver ?? Infinity)) throw new TypeError("Load failed"); // weak signal: big requests never arrive
      if (cardFailed < (opts.cardFailFirst ?? 0)) { cardFailed++; return json(500, { error: "dropped" }); }
      const markers = images.flatMap((im, index) => {
        const t = unb64(im.data);
        return t.startsWith("CARD:") ? [{ index, code: opts.misreadCards?.[t.slice(5)] ?? t.slice(5) }] : [];
      });
      if ((body as { fingerprint?: boolean }).fingerprint && !opts.noLooks) return json(200, { markers, fingerprints: images.map((im) => fingerprintOf(unb64(im.data))) });
      return json(200, { markers });
    }
    if (p === "/api/group-photos" && (body as { mode?: string }).mode === "look") {
      // Fake look split: a new garment starts where the ITEM number changes.
      const b = body as { images: Array<{ data: string }>; context?: number };
      const item = (im: { data: string }) => /ITEM:(\d+)/.exec(unb64(im.data))?.[1] ?? "?";
      const ctx = b.context ?? 0;
      const starts = b.images.flatMap((im, k) => (k >= ctx && (k === 0 || item(im) !== item(b.images[k - 1])) ? [k] : []));
      return json(200, { starts, unsure: [], kinds: b.images.map(() => "full") });
    }
    if (p === "/api/analyze-batch" && tooLarge < (opts.tooLargeFirst ?? 0)) {
      tooLarge++;
      return new Response("Request Entity Too Large", { status: 413, headers: { "content-type": "text/plain" } });
    }
    if (p === "/api/analyze-batch") {
      aiCalls++;
      inflightAi++;
      maxInflightAi = Math.max(maxInflightAi, inflightAi);
      await new Promise((r) => setTimeout(r, opts.analyzeMs ?? 5));
      inflightAi--;
      const groups = (body as { groups: Array<{ images: Array<{ data?: string; url?: string }> }> }).groups;
      return json(200, { results: groups.map((g) => opts.noCredit?.(++creditReads) ? { error: OUT_OF_CREDIT_MESSAGE } : (aiFailed < (opts.aiFailFirst ?? 0) ? (aiFailed++, { error: "Rate limited, try again." }) : aiFor(g.images))) });
    }
    if (p === "/api/batch-session" && method === "GET") {
      const open = [...sessions.entries()].filter(([, v]) => !v.closed).sort((a, b) => b[1].updatedAt - a[1].updatedAt)[0];
      const held = new URL(`http://x${path}`).searchParams.get("phone");
      const mine = held ? sessions.get(held) : undefined;
      // Like the real route: a batch the server took over is "unknown" here (the page asks about it itself).
      const taken = !!(mine?.state as { takenBy?: string } | undefined)?.takenBy;
      const phone = mine ? { phone: taken ? { state: "unknown", at: null } : { state: mine.closed ? "closed" : "open", at: mine.closed ? Date.now() : mine.savedAt } } : {};
      return json(200, { available: true, ...phone, session: open ? { id: open[0], state: open[1].state, savedAt: open[1].savedAt ? new Date(open[1].savedAt).toISOString() : null, heartbeatAt: new Date(open[1].heartbeatAt).toISOString() } : null });
    }
    const sm = p.match(/^\/api\/batch-session\/([0-9a-f-]{36})$/);
    if (sm) {
      const cur = sessions.get(sm[1]);
      if (method === "DELETE") { if (cur) { cur.closed = true; cur.state = {}; } return json(200, { ok: true }); }
      const st = (cur?.state ?? {}) as { takenBy?: string; takenIds?: string[] };
      const taken = cur?.closed && st.takenBy ? { takenBy: st.takenBy, takenIds: st.takenIds } : {};
      if (method === "GET") return json(200, cur && !cur.closed ? { session: { id: sm[1], state: cur.state, savedAt: cur.savedAt ? new Date(cur.savedAt).toISOString() : null } } : { session: null, ...taken });
      const b = (body ?? {}) as { state?: unknown; doneKeys?: string[]; savedAt?: number; step?: string };
      if (opts.claimFails && b.step && !b.state) return json(500, { error: "weak signal" });
      if (cur?.closed) return json(200, { ok: false, ...taken });
      if (!cur && !b.state) return json(200, { ok: false, missing: true });
      const next = cur ?? { state: {}, doneKeys: [], heartbeatAt: 0, savedAt: null, closed: false, updatedAt: 0 };
      if (b.state) { next.state = JSON.parse(JSON.stringify(b.state)); next.savedAt = b.savedAt ?? null; }
      if (b.step) next.step = b.step;
      if (b.doneKeys) next.doneKeys = b.doneKeys;
      next.heartbeatAt = Date.now(); next.updatedAt = Date.now() + ++seq;
      sessions.set(sm[1], next);
      return json(200, { ok: true });
    }
    if (p === "/api/pricing/suggest" && opts.priceHang) return new Promise<Response>(() => {});
    if (p === "/api/pricing/suggest") return json(200, { suggestedPrice: 24.99, avgSold: 25, activeRangeLow: 20, activeRangeHigh: 30, sellOdds: "High", comparableSoldCount: 0, comparableActiveCount: 8, priceSource: "comps", priceSourceLabel: "From 8 eBay listings", ...(opts.pricing ?? {}) });
    if (p === "/api/drafts/duplicates") return json(200, { matches: [] });
    if (p === "/api/drafts/skus") {
      const codes = (new URL(`http://x${path}`).searchParams.get("codes") ?? "").split(",");
      return json(200, { used: [...drafts.values()].filter((d) => codes.includes(String(d.customSku ?? d.custom_sku ?? ""))).map((d) => ({ sku: String(d.customSku ?? d.custom_sku), draftId: d.id })) });
    }
    if (p === "/api/drafts/status") {
      const ids = (new URL(`http://x${path}`).searchParams.get("ids") ?? "").split(",").filter(Boolean);
      return json(200, { items: ids.map((id) => { const d = drafts.get(id); return { id, exists: !!d, ebayListingId: (d?.ebay_listing_id as string) ?? null, updatedAt: (d?.updated_at as string) ?? null }; }) });
    }
    if (p === "/api/drafts" && method === "POST") {
      const { customSku: sku, saveId } = body as { customSku?: string; saveId?: string };
      if (saveId && drafts.has(saveId)) return json(200, { draft: drafts.get(saveId), alreadySaved: true });
      if (opts.uniqueSku && sku && [...drafts.values()].some((d) => (d.customSku ?? d.custom_sku) === sku)) return opts.uniqueSku === "raw" ? json(500, { error: 'duplicate key value violates unique constraint "drafts_custom_sku_unique"' }) : opts.uniqueSku === "holder" ? json(409, { error: `SKU ${sku} is on another draft that isn't listed: "Old tee".`, skuHolder: { id: "x", title: "Old tee", canTake: true } }) : json(409, { error: "That SKU is already used by another draft. Choose a different SKU." });
      const id = saveId ?? `00000000-0000-4${String(gen).padStart(3, "0")}-8000-${String(++seq).padStart(12, "0")}`;
      drafts.set(id, { ...(body as object), id, updated_at: new Date().toISOString() });
      return json(200, { id, draft: { id } });
    }
    const dm = p.match(/^\/api\/drafts\/([0-9a-f-]{36})$/);
    if (dm) {
      const d = drafts.get(dm[1]);
      if (!d) return json(404, { error: "Draft not found" });
      const wants = (body as { customSku?: string } | null)?.customSku;
      if (method === "PATCH" && opts.uniqueSku === "strict" && wants && [...drafts.values()].some((x) => x !== d && (x.customSku ?? x.custom_sku) === wants)) return json(409, { error: `SKU ${wants} is on an item that's listed or scheduled: "Old polo". Choose a different SKU.`, skuHolder: { id: "x", title: "Old polo", canTake: false } });
      if (method === "PATCH") Object.assign(d, body as object, { updated_at: new Date(Date.now() + ++seq).toISOString() });
      return json(200, { id: dm[1], draft: d });
    }
    if (p === "/api/sku/check") {
      const sku = new URL(`http://x${path}`).searchParams.get("sku") ?? "";
      return json(200, opts.liveSkus?.includes(sku) ? { status: "live", title: `SKU ${sku} is already on a live eBay listing`, message: "Old polo" } : { status: "free" });
    }
    if (p === "/api/ebay/list") {
      const { draftId, verifyOnly } = body as { draftId: string; verifyOnly?: boolean };
      if (!drafts.has(draftId)) return json(404, { error: "Draft not found" });
      if (verifyOnly) return json(200, { verified: true, feesTotal: 0.35, warnings: [] });
      const refused = opts.refuse?.(drafts.get(draftId)!, body as Record<string, unknown>);
      if (refused) return json(409, { error: refused });
      const existing = ebayListings.get(draftId);
      if (existing) return json(200, { success: true, listingId: existing, url: `https://www.ebay.com/itm/${existing}`, alreadyListed: true });
      ebayAddCalls++;
      const itemId = String(100000000000 + ebayAddCalls);
      ebayListings.set(draftId, itemId);
      drafts.get(draftId)!.ebay_listing_id = itemId;
      return json(200, { success: true, listingId: itemId, url: `https://www.ebay.com/itm/${itemId}` });
    }
    // ---- server queue (migration 029) ----
    if (p.startsWith("/api/jobs")) {
      if (!opts.queue) return json(200, { available: false });
      if (p === "/api/jobs/enqueue") {
        const b = body as { batchId: string; items?: Array<{ key: string; photoUrls: string[]; sku?: string }>; backstop?: { sessionId: string } };
        if (b.backstop && !b.items && !jobs.some((j) => j.batch_id === b.batchId && j.kind === "group")) {
          jobs.push({ id: `j${++seq}`, batch_id: b.batchId, item_key: "batch", kind: "group", status: "queued", input: { photoUrls: [], backstop: b.backstop }, attempts: 0, run_after: new Date(Date.now() + 60_000).toISOString() });
        }
        for (const it of b.items ?? []) {
          const existing = jobs.find((j) => j.batch_id === b.batchId && j.item_key === it.key && j.kind === "analyze");
          if (!existing) {
            jobs.push({ id: `j${++seq}`, batch_id: b.batchId, item_key: it.key, kind: "analyze", status: "queued", input: { ...(it as unknown as Record<string, unknown>), ...(b.backstop ? { backstop: b.backstop } : {}) }, attempts: 0, ...(b.backstop ? { run_after: new Date(Date.now() + 60_000).toISOString() } : {}) });
          } else if (!b.backstop && existing.status === "queued" && existing.input.backstop) {
            // Promotion: a waiting backstop becomes a normal job.
            existing.input = it as unknown as Record<string, unknown>;
            existing.run_after = undefined;
          }
        }
        return json(200, { available: true, enqueued: b.items?.length ?? 0, batchId: b.batchId });
      }
      if (p === "/api/jobs/publish-ready") {
        const b = body as { batchId: string; draftIds: string[]; auto?: boolean; scheduleAt?: string };
        if (b.auto && !opts.autoListLive) return json(409, { error: "Auto-list is off.", off: true });
        for (const id of b.draftIds) {
          const key = b.auto ? `auto-${id}` : id;
          if (!jobs.some((j) => j.batch_id === b.batchId && j.item_key === key && j.kind === "publish")) {
            jobs.push({
              id: `00000000-0000-4000-9000-${String(++seq).padStart(12, "0")}`, batch_id: b.batchId, item_key: key, kind: "publish", status: "queued", attempts: 0,
              input: { draftId: id, ...(b.auto ? { auto: true, draftUpdatedAt: drafts.get(id)?.updated_at ?? null } : {}), ...(b.scheduleAt ? { scheduleAt: b.scheduleAt } : {}) },
              ...(b.auto ? { run_after: new Date(Date.now() + 600_000).toISOString() } : {}),
            });
          }
        }
        return json(200, { available: true, enqueued: b.draftIds.length });
      }
      if (p === "/api/jobs/action") {
        const b = body as { action: string; batchId?: string; jobId?: string };
        let n = 0;
        for (const j of jobs) {
          if (j.status !== "queued") continue;
          if ((b.action === "cancel" && j.batch_id === b.batchId) || (b.action === "undo" && j.id === b.jobId)) { j.status = "canceled"; n++; }
        }
        return json(200, { ok: true, canceled: n });
      }
      if (p === "/api/jobs") {
        const batchId = new URL(`http://x${path}`).searchParams.get("batchId");
        return json(200, { available: true, jobs: jobs.filter((j) => (!batchId || j.batch_id === batchId) && !j.input.backstop) });
      }
      if (p === "/api/jobs/kick" || p === "/api/jobs/worker") return json(200, { available: true });
      return json(200, { available: true });
    }
    return json(404, { error: `fake server: no route ${method} ${p}` });
  }

  /** What the server does with a waiting sort job after `quietMs` without a word from the page (rules: groupBackstopDecision). */
  function takeOver(quietMs = HEARTBEAT_STALE_MS + 1): "none" | "skip" | "wait" | "run" {
    const j = jobs.find((x) => x.kind === "group" && x.status === "queued" && x.input.backstop);
    if (!j) return "none";
    const s = sessions.get(j.batch_id);
    const state = (s?.state ?? {}) as { photos?: Array<{ url?: string }>; serverFinish?: unknown };
    const d = groupBackstopDecision(s && { closed: s.closed, heartbeatAt: new Date(s.heartbeatAt).toISOString(), doneKeys: [], step: s.step, serverFinish: !!state.serverFinish }, j.batch_id, new Date().toISOString(), Date.now() + quietMs);
    if (d === "skip") j.status = "done";
    if (d !== "run" || !s) return d;
    const photos = state.photos ?? [];
    j.input = { photoUrls: photos.map((p) => p.url), tookOver: true, ...(state.serverFinish as object) };
    s.closed = true;
    s.state = { takenBy: j.batch_id, takenIds: photos.map(photoIdOf) };
    return d;
  }

  /** Runs due server publish jobs the way the worker would (auto-list re-checks included). */
  async function runServerJobs(now = Date.now()) {
    for (const j of jobs) {
      if (j.status !== "queued" || j.kind !== "publish") continue;
      if (j.run_after && Date.parse(j.run_after) > now) continue;
      j.status = "running";
      const draftId = j.input.draftId as string;
      const d = drafts.get(draftId);
      if (j.input.auto) {
        if (!d) { j.status = "done"; j.result = { skipped: "The draft is gone" }; continue; }
        if (d.ebay_listing_id) { j.status = "done"; j.result = { skipped: "Already listed" }; continue; }
        if (j.input.draftUpdatedAt && d.updated_at !== j.input.draftUpdatedAt) { j.status = "done"; j.result = { skipped: "You edited it — left for you to list" }; continue; }
      }
      const res = await (await route("POST", "/api/ebay/list", { draftId })).json();
      j.status = res.success ? "done" : "dead";
      j.result = res.success ? { listingId: res.listingId, url: res.url } : null;
      j.error = res.success ? null : res.error;
    }
  }

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const u = new URL(url, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    let body: unknown = null;
    if (typeof init?.body === "string") { try { body = JSON.parse(init.body); } catch { body = init.body; } }
    calls.push({ method, path: u.pathname + u.search, body, at: Date.now() });
    return route(method, u.pathname + u.search, body);
  });

  return {
    calls, drafts, jobs, ebayListings, sessions, fetchImpl, runServerJobs, takeOver, setOpts: (o: FakeServerOptions) => { Object.assign(opts, o); }, route,
    get ebayAddCalls() { return ebayAddCalls; },
    get aiCalls() { return aiCalls; },
    get maxInflightAi() { return maxInflightAi; },
    count: (path: string, method?: string) => calls.filter((c) => c.path.split("?")[0] === path && (!method || c.method === method)).length,
  };
}

/** happy-dom gaps: blob URLs that remember their Blob, <img> decode, a 2D canvas whose JPEG "is" the source photo. */
export function installBrowserStubs() {
  const blobs = new Map<string, Blob>();
  let n = 0;
  URL.createObjectURL = ((b: Blob) => { const u = `blob:fake/${++n}`; blobs.set(u, b); return u; }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = ((u: string) => { blobs.delete(u); }) as typeof URL.revokeObjectURL;
  const texts = new Map<string, string>();

  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    width = 1200; height = 1600; naturalWidth = 1200; naturalHeight = 1600;
    _text = "";
    set src(u: string) {
      void (async () => {
        const b = blobs.get(u);
        // A released blob: address doesn't load, like in a real browser.
        if (!b && u.startsWith("blob:")) { setTimeout(() => this.onerror?.(), 0); return; }
        this._text = b ? await b.text() : u.startsWith("data:") ? unb64(u.split(",")[1] ?? "") : u;
        texts.set(u, this._text);
        setTimeout(() => this.onload?.(), 0);
      })();
    }
  }
  (globalThis as unknown as { Image: unknown }).Image = FakeImage;
  (window as unknown as { Image: unknown }).Image = FakeImage;

  const proto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  proto.getContext = function (this: { _text?: string }) {
    return {
      drawImage: (img: FakeImage) => { this._text = img._text ?? (globalThis as { __cameraScene?: string }).__cameraScene ?? ""; },
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: () => {}, filter: "none", imageSmoothingQuality: "high",
    };
  };
  proto.toDataURL = function (this: { _text?: string }) { return `data:image/jpeg;base64,${b64(this._text ?? "")}`; };
  proto.toBlob = function (this: { _text?: string }, cb: (b: Blob) => void) { cb(new Blob([this._text ?? ""], { type: "image/jpeg" })); };

  // Live camera: a fake stream; the video "shows" globalThis.__cameraScene.
  const vproto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(vproto, "videoWidth", { get: () => 1920, configurable: true });
  Object.defineProperty(vproto, "videoHeight", { get: () => 1440, configurable: true });
  vproto.play = async () => {};
  Object.defineProperty(vproto, "srcObject", { get() { return null; }, set() {}, configurable: true });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  });

  // sendBeacon (hand-off on hide): recorded, delivered to fetch.
  const beacons: Array<{ url: string; body: string }> = [];
  (navigator as unknown as { sendBeacon: unknown }).sendBeacon = (url: string, data: Blob | string) => {
    void (async () => {
      const body = typeof data === "string" ? data : await (data as Blob).text();
      beacons.push({ url, body });
      await fetch(url, { method: "POST", body, headers: { "Content-Type": "application/json" } });
    })();
    return true;
  };
  return { blobs, beacons };
}

/** A fake photo: its bytes say what it is. */
export function photo(text: string, takenAt: number): File {
  return new File([text], `${text.replace(/[^A-Za-z0-9]/g, "_")}.jpg`, { type: "image/jpeg", lastModified: takenAt });
}

/**
 * `items` items, `perItem` photos each, plus a SKU card per item (first or last).
 * Photos within an item are 3 s apart; items 40 s apart.
 */
export function batchFiles(items: number, perItem: number, card: "first" | "last" | "none" = "last", t0 = Date.UTC(2026, 11, 4, 15)): File[] {
  const out: File[] = [];
  let t = t0;
  for (let i = 0; i < items; i++) {
    const shots: string[] = Array.from({ length: perItem }, (_, k) => `ITEM:${i}:${k}`);
    const sku = String(2000 + i);
    if (card === "first") shots.unshift(`CARD:${sku}`);
    if (card === "last") shots.push(`CARD:${sku}`);
    for (const s of shots) { out.push(photo(s, t)); t += 3000; }
    t += 40_000;
  }
  return out;
}
