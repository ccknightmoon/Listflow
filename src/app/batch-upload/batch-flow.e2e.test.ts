// @vitest-environment happy-dom
// End-to-end tests of the REAL /batch-upload page (speed stack, Dec 4, 2026):
// photos in -> SKU cards found -> streamed analysis -> review -> List all,
// with AI, eBay and Supabase faked (see batch-flow.harness.ts). iPhone 13/14
// viewport (390x844). Nothing here talks to a network.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { makeServer, installBrowserStubs, batchFiles, b64, unb64, photo } from "./batch-flow.harness";

// ---- module fakes (only what happy-dom can't do) ----
const shared = vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fake.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_fake";
  return { uploads: [] as string[], uploadMs: 2, prepMs: 0, failUploads: {} as Record<string, number>, recovery: { snap: null as unknown }, router: { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() } };
});
const uploads = shared.uploads;
vi.mock("@/lib/storage", async (orig) => {
  const real = await orig<typeof import("@/lib/storage")>();
  return {
    ...real,
    uploadThumbnail: vi.fn(async (src: unknown, opts: { key?: string } = {}) => {
      await new Promise((r) => setTimeout(r, shared.uploadMs));
      const k = String(opts.key).split("-").pop()!; // the photo's number in the batch
      if ((shared.failUploads[k] ?? 0) > 0) { shared.failUploads[k]--; throw new Error("weak signal"); }
      shared.uploads.push(opts.key ?? "?");
      const what = src instanceof Blob ? await src.text() : "";
      // The file name carries what the photo is, so the fake AI can read uploaded photos too.
      return `https://fake.supabase.co/storage/v1/object/public/photos/u/${opts.key}--${encodeURIComponent(what)}`;
    }),
  };
});
vi.mock("@supabase/ssr", () => {
  const q: Record<string, unknown> = {};
  const chain = () => new Proxy(q, { get: (_t, k) => (k === "then" ? (r: (v: unknown) => void) => r({ data: null, error: null }) : () => chain()) });
  return {
    createBrowserClient: () => ({
      auth: {
        getUser: async () => ({ data: { user: { id: "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61" } }, error: null }),
        getSession: async () => ({ data: { session: { access_token: "t", user: { id: "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61" } } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
      from: () => chain(),
      storage: { from: () => chain() },
      channel: () => chain(),
      removeChannel: () => {},
    }),
    createServerClient: () => ({}),
  };
});
vi.mock("@/lib/photo-pipeline-client", () => ({
  processPhoto: vi.fn(async (file: Blob) => {
    const what = await file.text();
    if (shared.prepMs) await new Promise((r) => setTimeout(r, shared.prepMs));
    if (what.startsWith("BAD")) throw new Error("Could not load image");
    return {
    blob: new Blob([await file.text()], { type: "image/jpeg" }), original: null, width: 1200, height: 1600, changed: false,
    params: { brightness: 1, contrast: 1, saturation: 1 }, score: 0.5, hash: null,
    thumb: new Blob([await file.text()], { type: "image/jpeg" }), // same content: grouping/AI fakes read it
    sharp: new Blob([await file.text()], { type: "image/jpeg" }),
  }; }),
  blobToBase64: vi.fn(async (b: Blob) => b64(await b.text())),
}));
vi.mock("@/lib/exif-time", () => ({ readCaptureTimeMs: vi.fn(async (f: File) => f.lastModified) }));
const recovery = shared.recovery;
vi.mock("@/lib/batch-recovery", async (orig) => {
  const real = await orig<typeof import("@/lib/batch-recovery")>();
  return {
    ...real,
    loadBatchRecovery: vi.fn(async () => shared.recovery.snap),
    saveBatchRecovery: vi.fn(async (s: unknown) => { shared.recovery.snap = s; }),
    clearBatchRecovery: vi.fn(async () => { shared.recovery.snap = null; }),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => shared.router, usePathname: () => "/batch-upload", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/confirm", () => ({ confirmAction: vi.fn(async () => true), registerConfirmHost: vi.fn() }));

import { setPendingPhotos } from "@/lib/pending-photos";
import { leftBatch } from "@/lib/left-batch";
import BatchUploadPage from "./page";

let root: Root | null = null;
let host: HTMLDivElement;
let server: ReturnType<typeof makeServer>;

async function settle(ms = 30, rounds = 40) {
  for (let i = 0; i < rounds; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
}
async function until(pred: () => boolean, label: string, maxMs = 20_000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > maxMs) throw new Error(`timed out waiting for: ${label}\n--- page text ---\n${host.textContent?.slice(0, 1500)}`);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }
}
function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(BatchUploadPage)));
}
/** Left the page inside the app (Home, Drafts...): the tab lives on. */
function leave() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
}
/** The app is gone: nothing of it runs on. */
function unmount() {
  leave();
  leftBatch.set(null);
}
const text = () => host.textContent ?? "";
const buttons = (re: RegExp) => [...host.querySelectorAll("button")].filter((b) => re.test(b.textContent ?? ""));
async function click(el: Element | undefined, label: string) {
  if (!el) throw new Error(`no button: ${label}\n${text().slice(0, 1200)}`);
  await act(async () => { (el as HTMLElement).click(); });
}
const analyzeCalls = () => server.calls.filter((c) => c.path === "/api/analyze-batch");
const savedDrafts = () => [...server.drafts.values()];

beforeEach(() => {
  uploads.length = 0;
  shared.uploadMs = 2;
  shared.prepMs = 0;
  shared.failUploads = {};
  shared.router.push.mockClear();
  shared.router.replace.mockClear();
  recovery.snap = null;
  Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
  installBrowserStubs();
});
afterEach(() => { unmount(); });

function start(opts: Parameters<typeof makeServer>[0] = {}) {
  server = makeServer({ speed: { autoStart: true }, ...opts });
  vi.stubGlobal("fetch", server.fetchImpl);
  window.fetch = server.fetchImpl as unknown as typeof fetch;
}

describe("batch upload, end to end (fake AI/eBay, iPhone viewport)", () => {
  it("30 items, SKU card LAST: cards found, streamed analysis, SKUs prefilled, cards never listing photos, one draft per item", async () => {
    start();
    const files = batchFiles(30, 3, "last");
    setPendingPhotos("batch", files);
    const t0 = Date.now();
    mount();
    await until(() => savedDrafts().length >= 30, "30 drafts auto-saved", 30_000);
    await settle(20, 10);
    const ms = Date.now() - t0;
    // One AI call per item, never more than the page's concurrency at once.
    expect(analyzeCalls().length).toBe(30);
    expect(server.maxInflightAi).toBeLessThanOrEqual(9);
    // Every draft: its own SKU from the card, no card photo among its photos.
    const skus = savedDrafts().map((d) => d.customSku ?? d.custom_sku).sort();
    expect(skus).toEqual(Array.from({ length: 30 }, (_, i) => String(2000 + i)).sort());
    for (const c of analyzeCalls()) {
      const imgs = (c.body as { groups: Array<{ images: Array<{ data?: string; url?: string }> }> }).groups[0].images;
      for (const im of imgs) expect(im.data ? Buffer.from(im.data, "base64").toString() : im.url).not.toMatch(/CARD/);
    }
    for (const d of savedDrafts()) expect(JSON.stringify(d.photoUrls ?? d.photo_urls ?? [])).not.toMatch(/CARD/i);
    expect(server.drafts.size).toBe(30); // no double drafts
    expect(/Cannot read properties/.test(text())).toBe(false); // regression: analysis workers ran past the end
    expect(ms).toBeLessThan(30_000);
  }, 60_000);

  it("SKU already used by another draft (misread card, Dec 12): the item still saves, without the SKU, and the card says so", async () => {
    start({ uniqueSku: true });
    server.drafts.set("00000000-0000-4999-8000-000000000001", { id: "00000000-0000-4999-8000-000000000001", customSku: "2001", updated_at: new Date().toISOString() });
    setPendingPhotos("batch", batchFiles(3, 3, "last"));
    mount();
    await until(() => savedDrafts().length >= 4, "all 3 items saved next to the existing draft", 20_000);
    const skus = savedDrafts().map((d) => d.customSku ?? null);
    expect(skus.filter((x) => x === "2001").length).toBe(1);
    expect(skus).toContain("2000");
    expect(skus).toContain("2002");
    await until(() => /saved without (a SKU|one)/.test(text()), "card note");
  }, 40_000);

  it("SKU already used, old raw database error (Dec 12 List tap): still saves without the SKU", async () => {
    start({ uniqueSku: "raw" });
    server.drafts.set("00000000-0000-4999-8000-000000000001", { id: "00000000-0000-4999-8000-000000000001", customSku: "2001", updated_at: new Date().toISOString() });
    setPendingPhotos("batch", batchFiles(3, 3, "last"));
    mount();
    await until(() => savedDrafts().length >= 4, "all 3 items saved", 20_000);
    expect(text()).not.toMatch(/duplicate key/);
  }, 40_000);

  it("SKU on another unlisted draft, Dec 15 wording (Sel's 1815-1817, Dec 20): still saves without the SKU instead of failing", async () => {
    start({ uniqueSku: "holder" });
    server.drafts.set("00000000-0000-4999-8000-000000000001", { id: "00000000-0000-4999-8000-000000000001", customSku: "2001", updated_at: new Date().toISOString() });
    setPendingPhotos("batch", batchFiles(3, 3, "last"));
    mount();
    await until(() => savedDrafts().length >= 4, "all 3 items saved", 20_000);
    expect(text()).not.toMatch(/Failed to save draft/);
    await until(() => /saved without (a SKU|one)/.test(text()), "card note");
  }, 40_000);

  it("SKU cards misread on the thumbnail (Dec 12 plan): re-read sharp and fixed into one run", async () => {
    start({ misreadCards: { "2002": "2902", "2003": "2002", "2004": "204" } });
    setPendingPhotos("batch", batchFiles(5, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 5, "5 drafts", 30_000);
    const skus = savedDrafts().map((d) => String(d.customSku ?? d.custom_sku)).sort();
    expect(skus).toEqual(["2000", "2001", "2002", "2003", "2004"]);
    expect(server.calls.some((c) => c.path === "/api/detect-item-dividers" && (c.body as { read?: boolean }).read)).toBe(true);
  }, 60_000);

  it("picker hands photos back shuffled (every 3 reversed, iPhone Dec 11): shot order restored, each item gets only its own photos", async () => {
    start();
    const files = batchFiles(4, 3, "last");
    const shuffled: File[] = [];
    for (let i = 0; i < files.length; i += 3) shuffled.push(...files.slice(i, i + 3).reverse());
    setPendingPhotos("batch", shuffled);
    mount();
    await until(() => savedDrafts().length >= 4, "4 drafts");
    await settle(20, 5);
    const skus = savedDrafts().map((d) => String(d.customSku ?? d.custom_sku)).sort();
    expect(skus).toEqual(["2000", "2001", "2002", "2003"]);
    for (const c of analyzeCalls()) {
      const imgs = (c.body as { groups: Array<{ images: Array<{ data?: string; url?: string }> }> }).groups[0].images;
      const items = new Set(imgs.map((im) => /ITEM:(\d+)/.exec(im.data ? Buffer.from(im.data, "base64").toString() : decodeURIComponent(String(im.url)))?.[1] ?? "?"));
      expect(items.size).toBe(1);
    }
  }, 60_000);

  // Strict markers (Dec 13, Sel's rule): items are cut at SKU photos only.
  // Pauses and looks never split or move photos; a missed card is flagged.
  it("missed FIRST SKU card: never split on the pause, the merged item is flagged, nothing starts by itself", async () => {
    start({ noLooks: true });
    const files: File[] = [];
    let t = Date.UTC(2026, 11, 11, 15);
    for (let i = 0; i < 4; i++) {
      for (let k = 0; k < 4; k++) { files.push(photo(`ITEM:${i}:${k}`, t)); t += 5_000; }
      if (i !== 0) { files.push(photo(`CARD:${2000 + i}`, t)); t += 5_000; } // item 0's card was never shot
      t += 150_000;
    }
    setPendingPhotos("batch", files);
    mount();
    await until(() => !!host.querySelector('[data-testid="split-suspects"]'), "flagged");
    await settle(20, 5);
    expect(savedDrafts().length).toBe(0); // not started by itself
    expect(text()).toMatch(/Item 1 · 8 photos/); // the long pause split nothing
    expect(host.querySelector('[data-testid="auto-fixes"]')).toBeNull();
  }, 60_000);

  it("missed SKU card between two items (skipped number): flagged, never guessed, nothing starts", async () => {
    start();
    const files: File[] = [];
    let t = Date.UTC(2026, 11, 12, 15);
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 3; k++) { files.push(photo(`ITEM:${i}:${k}`, t)); t += 3_000; }
      if (i !== 1) { files.push(photo(`CARD:${2000 + i}`, t)); t += 3_000; } // item 1's card was missed
      t += 40_000;
    }
    setPendingPhotos("batch", files);
    mount();
    await until(() => !!host.querySelector('[data-testid="split-suspects"]'), "flagged");
    await settle(20, 5);
    expect(savedDrafts().length).toBe(0);
    expect(text()).toMatch(/Item 2 · 6 photos/);
    expect(host.querySelector('[data-testid="auto-fixes"]')).toBeNull();
  }, 60_000);

  it("a photo that only LOOKS out of place stays where the SKU cards put it (markers only)", async () => {
    start();
    const files: File[] = [];
    let t = Date.UTC(2026, 11, 12, 16);
    const shots = [["ITEM:0:0", "ITEM:0:1", "ITEM:0:2", "ITEM:1:0", "CARD:2000"], ["ITEM:1:0:again", "ITEM:1:1", "ITEM:1:3", "CARD:2001"], ["ITEM:2:0", "ITEM:2:1", "CARD:2002"]];
    for (const item of shots) { for (const s of item) { files.push(photo(s, t)); t += 3_000; } t += 40_000; }
    setPendingPhotos("batch", files);
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts", 30_000);
    expect(host.querySelector('[data-testid="split-suspects"]')).toBeNull();
    expect(host.querySelector('[data-testid="auto-fixes"]')).toBeNull();
  }, 60_000);

  it("no SKU photo found at all: the batch is grouped by look, SKUs blank, nothing starts by itself", async () => {
    start();
    setPendingPhotos("batch", batchFiles(4, 2, "none"));
    mount();
    await until(() => /No SKU photos were found/.test(text()), "grouped-by-look notice");
    expect(text()).toMatch(/into 4 items/);
    expect(text()).not.toMatch(/Couldn't find any SKU photos/);
    expect(savedDrafts().length).toBe(0);
  }, 60_000);

  it("SKU card FIRST works the same", async () => {
    start();
    setPendingPhotos("batch", batchFiles(6, 3, "first"));
    mount();
    await until(() => savedDrafts().length >= 6, "6 drafts");
    await settle(20, 5);
    const skus = savedDrafts().map((d) => String(d.customSku ?? d.custom_sku)).sort();
    expect(skus).toEqual(["2000", "2001", "2002", "2003", "2004", "2005"]);
    expect(server.drafts.size).toBe(6);
  }, 60_000);

  it("300 photos (75 items x 3 + cards): finishes, bounded concurrency, uploads once per photo", async () => {
    start({ analyzeMs: 1 });
    const files = batchFiles(75, 3, "last"); // 300 photos
    expect(files.length).toBe(300);
    setPendingPhotos("batch", files);
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = Date.now();
    mount();
    await until(() => savedDrafts().length >= 75, "75 drafts", 120_000);
    await settle(20, 10);
    const ms = Date.now() - t0;
    expect(analyzeCalls().length).toBe(75);
    expect(server.maxInflightAi).toBeLessThanOrEqual(9);
    // Each photo uploaded exactly once (stable names, no re-uploads).
    expect(new Set(uploads).size).toBe(uploads.length);
    expect(uploads.length).toBeLessThanOrEqual(300);
    const heapMb = (process.memoryUsage().heapUsed - heap0) / 1e6;
    console.log(`[e2e] 300 photos -> 75 drafts in ${ms} ms, heap +${heapMb.toFixed(1)} MB, uploads ${uploads.length}`);
    expect(ms).toBeLessThan(120_000);
  }, 180_000);

  it("List all ready (in-app queue, mocked eBay): one eBay listing per item, retry-safe", async () => {
    start();
    setPendingPhotos("batch", batchFiles(4, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 4, "4 drafts");
    await until(() => buttons(/^List all/i).length > 0 || buttons(/List \d+ ready/i).length > 0, "List all button");
    await click(buttons(/^List all/i)[0] ?? buttons(/List \d+ ready/i)[0], "List all");
    await until(() => server.ebayListings.size >= 4, "4 listings", 30_000);
    await settle(20, 10);
    expect(server.ebayAddCalls).toBe(4);
    expect(server.drafts.size).toBe(4);
  }, 60_000);

  it("a guessed price isn't Ready until the seller says it's right (Dec 23)", async () => {
    start({ pricing: { priceSource: "kind", comparableActiveCount: 0, priceSourceLabel: "Your usual price" } });
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 2, "2 drafts");
    await until(() => host.querySelectorAll("[data-ready-compact] [data-testid=quick-price]").length === 2, "both rows ask about the price");
    expect(buttons(/List \d+ ready now/i).length).toBe(0);
    // One tap in the short row; the card needn't be opened (Dec 31).
    await click(host.querySelector<HTMLButtonElement>("[data-ready-compact] [data-testid=quick-price] button")!, "Price is right");
    await until(() => host.querySelectorAll("[data-ready-compact] [data-testid=quick-price]").length === 1, "one left");
    await until(() => buttons(/List 1 ready now/i).length > 0, "the confirmed one is Ready");
  }, 60_000);

  it("a batch read before the youth check is caught when it's opened again: one tap makes it a kids' item (Jan 1)", async () => {
    start({ aiExtra: { tag: { size: "L", sizeLine: "Youth L" }, categoryPath: "Clothing, Shoes & Accessories > Men > Men's Clothing > Shirts > T-Shirts" } });
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 2, "2 drafts");
    await settle(20, 10);
    unmount();
    mount(); // reopened: nothing is read again
    const asked = () => host.querySelectorAll("[data-ready-compact] [data-testid=quick-kids]").length;
    await until(() => asked() === 2, "both ask about the youth tag");
    expect(analyzeCalls().length).toBe(2);
    expect(buttons(/List \d+ ready now/i).length).toBe(0);
    await click(host.querySelector<HTMLButtonElement>("[data-ready-compact] [data-testid=quick-kids] button")!, "Make it Youth L");
    await until(() => asked() === 1, "one left");
    await until(() => savedDrafts().some((d) => /Youth (Size )?L/.test(String(d.title)) && JSON.stringify(d).includes("175521") && JSON.stringify(d).includes('"Department":["Boys"]')), "title, category and department saved");
    await click(buttons(/Keep it adult/)[0], "Keep it adult");
    await until(() => asked() === 0, "answered");
    await until(() => buttons(/List 2 ready now/i).length > 0, "both Ready");
  }, 60_000);

  // Regression (Dec 4): with 4+ items, 2 of List all's 3 workers ran past the
  // end of the list after an await, the whole action threw and -- on the
  // server path -- nothing was ever handed to the server ("Listing…" forever).
  for (const n of [3, 5, 7]) {
    it(`List all via the SERVER queue (${n} items): one publish job per draft, all listed once, spinner stops`, async () => {
      start({ queue: true });
      setPendingPhotos("batch", batchFiles(n, 2, "last"));
      mount();
      await until(() => savedDrafts().length >= n, `${n} drafts`);
      await until(() => buttons(/List \d+ ready now/i).length > 0, "List all button");
      await click(buttons(/List \d+ ready now/i)[0], "List all");
      await until(() => server.jobs.filter((j) => j.kind === "publish").length >= n, `${n} publish jobs`);
      await settle(20, 5);
      expect(server.jobs.filter((j) => j.kind === "publish").length).toBe(n);
      await server.runServerJobs();
      await until(() => server.ebayListings.size >= n, "listed");
      await until(() => /All listed on eBay/.test(text()), "page shows all listed", 15_000);
      // The page turns into the "batch done" screen with one big next step.
      await until(() => document.querySelector("[data-testid=batch-done-headline]")?.textContent === `${n} listed`, "batch done screen");
      expect(document.querySelector("[data-testid=results-body]")?.hasAttribute("hidden")).toBe(true);
      expect(document.querySelector("[data-testid=next-batch]")).not.toBeNull();
      // A second worker pass / retry never makes a second listing.
      await server.runServerJobs();
      expect(server.ebayAddCalls).toBe(n);
      expect(/Cannot read properties/.test(text())).toBe(false);
    }, 60_000);
  }

  it("saved line, then Review & list → approve all → Schedule: publish jobs carry the picked time", async () => {
    start({ queue: true });
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await until(() => /All 3 saved to Drafts/.test(text()), "saved line");
    expect(buttons(/^Done for now$/).length).toBe(1);
    await until(() => buttons(/Review & list/).length > 0, "Review & list");
    await click(buttons(/Review & list/)[0], "Review & list");
    for (let k = 0; k < 3; k++) {
      await until(() => buttons(/Approve/).length > 0 || /All reviewed/.test(text()), "approve button");
      if (/All reviewed/.test(text())) break;
      await click(buttons(/Approve/)[0], "Approve");
    }
    await until(() => /All reviewed/.test(text()), "all reviewed");
    await click(buttons(/Schedule…/)[0], "Schedule…");
    await click(buttons(/^Tomorrow 8 AM$/)[0], "Tomorrow 8 AM");
    await until(() => buttons(/Schedule 3 for/).length > 0, "confirm schedule");
    await click(buttons(/Schedule 3 for/)[0], "Schedule 3");
    await until(() => server.jobs.filter((j) => j.kind === "publish").length >= 3, "3 publish jobs");
    const want = new Date(); want.setDate(want.getDate() + 1); want.setHours(8, 0, 0, 0);
    // SKU order (Dec 12): a scheduled batch starts one minute apart, first item at the picked time.
    const times = server.jobs.filter((x) => x.kind === "publish").map((j) => Date.parse(j.input.scheduleAt as string)).sort((a, b) => a - b);
    times.forEach((t, k) => expect(t).toBe(want.getTime() + k * 60_000));
  }, 60_000);

  it("Retry failed retries a few at a time, each failed item once", async () => {
    start({ aiFailFirst: 6, analyzeMs: 60 });
    setPendingPhotos("batch", batchFiles(8, 2, "last"));
    mount();
    await until(() => buttons(/6 couldn't be read · Retry/).length > 0, "6 failed");
    // Items 7 and 8 start only once one of the first 6 (read at once) is back,
    // so wait for every first read before counting the retries.
    await until(() => server.aiCalls >= 8, "all 8 first reads");
    const before = server.aiCalls;
    expect(before).toBe(8);
    const inflightBefore = server.maxInflightAi;
    await click(buttons(/6 couldn't be read · Retry/)[0], "Retry failed");
    await until(() => savedDrafts().length >= 8, "all 8 drafts");
    expect(server.aiCalls - before).toBe(6);
    expect(server.maxInflightAi).toBeGreaterThanOrEqual(Math.min(2, inflightBefore || 2));
  }, 60_000);

  const comeBack = async () => {
    for (const v of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    }
  };

  it("AI credit runs out mid-batch: coming back after adding credit reads the rest, no tap, no price lookups for unread items", async () => {
    let added = false;
    start({ noCredit: (reads) => !added && reads > 4, analyzeMs: 30 });
    setPendingPhotos("batch", batchFiles(6, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 4 && document.querySelector('[data-testid="credit-note"]') !== null, "4 drafts and the credit note");
    await until(() => server.aiCalls >= 6, "all 6 tried");
    await settle(20, 5);
    const priced = server.count("/api/pricing/suggest");
    // Back without credit: one free try, everything stays waiting.
    await comeBack();
    await until(() => server.aiCalls === 7, "one try");
    await settle(20, 8);
    expect(server.aiCalls).toBe(7);
    expect(server.count("/api/pricing/suggest")).toBe(priced);
    expect(text()).toMatch(/2 items are waiting to be read/);
    // Credit added.
    added = true;
    await comeBack();
    await until(() => savedDrafts().length >= 6, "the last 2 items");
    await until(() => document.querySelector('[data-testid="credit-note"]') === null, "the note goes away");
    expect(server.aiCalls).toBe(9);
    expect(new Set(savedDrafts().map((d) => d.customSku ?? d.custom_sku)).size).toBe(6);
  }, 60_000);

  it("Done for now, then Upload new photos: a NEW batch (old photos never re-analysed, old drafts untouched)", async () => {
    start({ analyzeMs: 20 });
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts");
    const oldDrafts = JSON.stringify(savedDrafts().map((d) => [d.id, d.title]));
    unmount(); // Done for now / leave the page
    expect(server.aiCalls).toBe(3);
    setPendingPhotos("batch", batchFiles(2, 2, "last", Date.UTC(2026, 11, 5, 15)));
    mount();
    await until(() => savedDrafts().length >= 5, "2 new drafts");
    await settle(20, 20);
    expect(server.aiCalls).toBe(5); // only the 2 new items
    expect(server.drafts.size).toBe(5);
    expect(JSON.stringify(savedDrafts().slice(0, 3).map((d) => [d.id, d.title]))).toBe(oldDrafts);
    expect(host.querySelector('[data-testid="parked-note"]')?.textContent).toMatch(/last batch's 3 items are in Drafts/);
    expect(/Review & list \(2\)/.test(text())).toBe(true);
  }, 60_000);

  it("Done for now, then Take photos: camera starts a new batch too", async () => {
    start({ analyzeMs: 20 });
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 2, "2 drafts");
    unmount();
    window.history.replaceState(null, "", "/batch-upload?camera=1");
    mount();
    await until(() => !!host.querySelector('[data-testid="parked-note"]'), "parked note");
    await settle(20, 10);
    expect(server.aiCalls).toBe(2); // nothing re-analysed
    expect(/Review & list/.test(text())).toBe(false); // old results not restored into this batch
    window.history.replaceState(null, "", "/batch-upload");
  }, 60_000);

  it("a second pick while the first is still preparing is held off (no mixed-up photo numbers)", async () => {
    start({ analyzeMs: 20 });
    mount();
    const input = [...host.querySelectorAll<HTMLInputElement>('input[type="file"][multiple]')].find((el) => el.closest('.border-dashed'))!;
    const pick = (files: File[]) => {
      Object.defineProperty(input, "files", { configurable: true, value: files });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    // Second pick lands while the first is still preparing.
    await act(async () => { pick(batchFiles(3, 2, "last")); pick(batchFiles(2, 2, "last", Date.UTC(2026, 11, 5, 15))); });
    expect(/Still preparing the last photos/.test(text())).toBe(true);
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await settle(20, 20);
    // Every uploaded photo key is unique and each draft's photos are its own.
    const keys = [...uploads];
    expect(new Set(keys).size).toBe(keys.length);
    expect(savedDrafts().length).toBe(3);
  }, 60_000);

  // Every card-search call's photos, as text ("ITEM:1:0", "CARD:1001").
  const cardSearchPhotos = () => server.calls
    .filter((c) => c.path === "/api/detect-item-dividers" && !(c.body as { read?: boolean }).read)
    .flatMap((c) => ((c.body as { images?: Array<{ data: string }> }).images ?? []).map((im) => unb64(im.data)));
  const pickInput = () => [...host.querySelectorAll<HTMLInputElement>('input[type="file"][multiple]')].find((el) => el.closest(".border-dashed"))!;
  const pick = (files: File[]) => {
    const input = pickInput();
    Object.defineProperty(input, "files", { configurable: true, value: files });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  it("big pick (Dec 22): progress shows right away, SKU cards are looked for while photos load, each photo asked once", async () => {
    start();
    shared.prepMs = 20;
    setPendingPhotos("batch", batchFiles(25, 3, "last"));
    mount();
    await until(() => !!host.querySelector('[data-testid="preparing"]'), "progress pop-up", 1000);
    expect(text()).toMatch(/Adding 100 photos/);
    await until(() => cardSearchPhotos().length > 0, "card search while loading");
    expect(host.querySelector('[data-testid="preparing"]')).toBeTruthy(); // still loading
    expect(buttons(/Make drafts/).every((b) => b.disabled)).toBe(true);
    await until(() => savedDrafts().length >= 25, "25 drafts", 30_000);
    expect(host.querySelector('[data-testid="preparing"]')).toBeNull();
    expect(cardSearchPhotos().length).toBe(100);
    expect(new Set(cardSearchPhotos()).size).toBe(100);
    expect(new Set(savedDrafts().map((d) => d.customSku ?? d.custom_sku)).size).toBe(25);
  }, 60_000);

  it("the early card search fails (weak signal): the normal search still finds every card", async () => {
    start({ cardFailFirst: 2 });
    setPendingPhotos("batch", batchFiles(10, 3, "last"));
    mount();
    await until(() => savedDrafts().length >= 10, "10 drafts", 30_000);
    expect(new Set(savedDrafts().map((d) => d.customSku ?? d.custom_sku)).size).toBe(10);
  }, 60_000);

  it("weak signal (Dec 30): big search parts never arrive, small pieces do, every SKU is found", async () => {
    start({ cardWeakOver: 5 });
    setPendingPhotos("batch", batchFiles(12, 3, "last"));
    mount();
    await until(() => savedDrafts().length >= 12, "12 drafts", 40_000);
    expect(new Set(savedDrafts().map((d) => d.customSku ?? d.custom_sku)).size).toBe(12);
    expect(new Set(uploads).size).toBe(uploads.length);
  }, 60_000);

  type Sent = { groups: Array<{ images: Array<{ data?: string; url?: string }> }> };
  it("uploads that gave up (Dec 30, Sel's polo): they go up again before the AI read, never full size inside it", async () => {
    // All three tries of the first item's photos fail while the photos are still being checked.
    shared.failUploads = { 0: 3, 1: 3, 2: 3 };
    start({ speed: { autoStart: false } });
    setPendingPhotos("batch", batchFiles(3, 3, "last"));
    mount();
    await until(() => Object.values(shared.failUploads).every((n) => n === 0) && uploads.length === 9, "first uploads gave up", 40_000);
    await settle(20, 10);
    await click(buttons(/Make drafts/)[0], "Make drafts");
    await until(() => savedDrafts().length >= 3, "3 drafts", 30_000);
    const images = analyzeCalls().flatMap((c) => (c.body as Sent).groups.flatMap((g) => g.images));
    expect(images.length).toBe(9);
    expect(images.every((im) => im.url && !im.data)).toBe(true);
    expect(new Set(uploads).size).toBe(uploads.length);
  }, 90_000);

  it("the server says too large anyway (Dec 30): the item is sent again by itself and gets read", async () => {
    start({ tooLargeFirst: 1 });
    setPendingPhotos("batch", batchFiles(3, 3, "last"));
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts", 30_000);
    expect(text()).not.toMatch(/too (big|large) to send/i);
  }, 60_000);

  it("no usable signal (Dec 30): the search stops and says so instead of trying forever", async () => {
    start({ cardWeakOver: 0 });
    setPendingPhotos("batch", batchFiles(12, 3, "last"));
    mount();
    await until(() => /Couldn't check the photos for SKU photos/.test(text()), "weak signal message", 30_000);
    expect(savedDrafts().length).toBe(0);
  }, 60_000);

  it("one photo that can't be read is left out, named, and a second pick keeps every photo with its own item", async () => {
    start({ speed: { autoStart: false } });
    mount();
    const first = batchFiles(3, 2, "last");
    const bad = new File(["BAD"], "bad.jpg", { type: "image/jpeg", lastModified: first[1].lastModified + 1 });
    await act(async () => { pick([first[0], first[1], bad, ...first.slice(2)]); });
    await until(() => /1 photo couldn't be read and was left out/.test(text()), "left-out note");
    await until(() => !host.querySelector('[data-testid="preparing"]'), "first pick in");
    // 15 minutes later in shot time, other item numbers.
    const second = batchFiles(5, 2, "last", Date.UTC(2027, 0, 1)).slice(9);
    await act(async () => { pick(second); });
    await until(() => uploads.length >= first.length + second.length, "all uploaded");
    expect(new Set(uploads).size).toBe(uploads.length);
    expect(uploads.length).toBe(first.length + second.length);
    await until(() => !host.querySelector('[data-testid="preparing"]'), "second pick in");
    await click(buttons(/Make drafts/)[0], "Make drafts");
    await until(() => savedDrafts().length >= 5, "5 drafts", 30_000);
    for (const d of savedDrafts()) {
      const urls = JSON.stringify(d.photoUrls ?? d.photo_urls);
      const items = new Set([...decodeURIComponent(urls).matchAll(/ITEM:(\d+)/g)].map((m) => m[1]));
      expect(items.size).toBe(1);
    }
  }, 60_000);

  it("only unreadable photos: says so, the pop-up goes away and picking again works", async () => {
    start({ speed: { autoStart: false } });
    mount();
    await act(async () => { pick([new File(["BAD"], "a.jpg", { type: "image/jpeg" })]); });
    await until(() => /none of them could be read/.test(text()), "message");
    expect(host.querySelector('[data-testid="preparing"]')).toBeNull();
    await act(async () => { pick(batchFiles(2, 2, "last")); });
    await until(() => uploads.length >= 6, "next pick uploads");
  }, 30_000);

  // ---- Safe to leave (Dec 22): the app closed at each point ----
  const leaveLine = () => host.querySelector('[data-testid="leave-status"]')?.textContent ?? "";
  const itemsOf = (d: Record<string, unknown>) => new Set([...decodeURIComponent(JSON.stringify(d.photoUrls ?? d.photo_urls)).matchAll(/ITEM:(\d+)/g)].map((m) => m[1]));
  const expectRightDrafts = (n: number) => {
    expect(savedDrafts().length).toBe(n);
    for (const d of savedDrafts()) {
      const items = itemsOf(d);
      expect(items.size).toBe(1);
      expect(d.customSku ?? d.custom_sku).toBe(String(2000 + Number([...items][0])));
    }
  };

  it("app killed while photos get ready: the ready ones are kept, nothing starts, picking again adds only the missing ones", async () => {
    start();
    shared.prepMs = 250;
    const files = batchFiles(8, 3, "last");
    setPendingPhotos("batch", files);
    mount();
    const saved = () => recovery.snap as { photos: unknown[]; partialPick?: { ready: number; total: number } } | null;
    await until(() => (saved()?.photos.length ?? 0) >= 4, "photos kept while the pick is still coming in");
    unmount(); // killed: no events
    const kept = saved()!.photos.length;
    expect(kept).toBeLessThan(32);
    expect(saved()!.partialPick).toMatchObject({ ready: kept, total: 32 });
    shared.prepMs = 0;
    mount();
    await until(() => !!host.querySelector('[data-testid="partial-pick"]'), "cut-off note");
    expect(text()).toContain(`${kept} of 32`);
    await settle(50, 45); // longer than the auto-start wait
    expect(savedDrafts().length).toBe(0);
    await act(async () => { pick(files); });
    await until(() => !host.querySelector('[data-testid="partial-pick"]') && !host.querySelector('[data-testid="preparing"]'), "second pick in");
    await settle(20, 10);
    if (!savedDrafts().length && buttons(/Make drafts/)[0] && !buttons(/Make drafts/)[0].disabled) await click(buttons(/Make drafts/)[0], "Make drafts");
    await until(() => savedDrafts().length >= 8, "8 drafts", 30_000);
    await settle(20, 20);
    expectRightDrafts(8);
    for (const d of savedDrafts()) expect(((d.photoUrls ?? d.photo_urls) as string[]).length).toBe(3); // none doubled, none missing
  }, 60_000);

  it("all photos uploaded, then the phone dies: the server takes the batch over once; reopening shows it on Batches", async () => {
    start({ queue: true, cardHang: true });
    setPendingPhotos("batch", batchFiles(6, 3, "last"));
    mount();
    await until(() => /Safe to leave now/.test(leaveLine()), "safe to leave", 30_000);
    expect(server.takeOver(0)).toBe("wait"); // the page is alive
    unmount();
    expect(server.takeOver()).toBe("run");
    const j = server.jobs.find((x) => x.kind === "group")!;
    expect((j.input.photoUrls as string[]).length).toBe(24);
    expect(j.input.cards).toBe(true);
    expect(new Set(j.input.photoUrls as string[]).size).toBe(24);
    mount();
    await until(() => shared.router.replace.mock.calls.length > 0, "sent to Batches");
    expect(shared.router.replace).toHaveBeenCalledWith(`/batches?batch=${j.batch_id}`);
    await settle(30, 30);
    expect(server.aiCalls).toBe(0); // never read here too
    expect(savedDrafts().length).toBe(0);
    expect(recovery.snap).toBeNull();
  }, 60_000);

  it("the server took over while the app was only in the background: the page lets go", async () => {
    start({ queue: true, cardHang: true });
    setPendingPhotos("batch", batchFiles(4, 2, "last"));
    mount();
    await until(() => /Safe to leave now/.test(leaveLine()), "safe to leave", 30_000);
    expect(server.takeOver()).toBe("run");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await until(() => shared.router.push.mock.calls.some((c) => String(c[0]).startsWith("/batches?batch=")), "sent to Batches");
    await settle(30, 20);
    expect(server.aiCalls).toBe(0);
    expect(recovery.snap).toBeNull();
  }, 60_000);

  it("back in time: the page finishes the batch itself and the server stands down", async () => {
    start({ queue: true });
    setPendingPhotos("batch", batchFiles(5, 3, "last"));
    mount();
    await until(() => savedDrafts().length >= 5, "5 drafts", 30_000);
    await settle(20, 10);
    expect(server.takeOver()).not.toBe("run");
    expectRightDrafts(5);
  }, 60_000);

  it("the server can't be told to stand down (weak signal): nothing is read twice, Analyze can be tapped again", async () => {
    const opts = { queue: true, claimFails: true };
    start(opts);
    setPendingPhotos("batch", batchFiles(3, 3, "last"));
    shared.uploadMs = 1;
    mount();
    await until(() => /Weak signal: couldn't start/.test(text()) , "claim refused", 30_000);
    expect(savedDrafts().length).toBe(0);
    server.setOpts({ claimFails: false });
    await click(buttons(/Analyze|Make drafts/)[0], "Analyze again");
    await until(() => savedDrafts().length >= 3, "3 drafts", 30_000);
    await settle(20, 20);
    expectRightDrafts(3);
    expect(server.aiCalls).toBe(3);
  }, 60_000);

  it("Stop during the SKU card search: the server doesn't sort it either", async () => {
    start({ queue: true, cardHang: true });
    setPendingPhotos("batch", batchFiles(4, 3, "last"));
    mount();
    await until(() => /Safe to leave now/.test(leaveLine()), "safe to leave", 30_000);
    await until(() => buttons(/^Stop/).length > 0, "Stop button", 30_000);
    await click(buttons(/^Stop/)[0], "Stop");
    await settle(50, 80);
    expect(leaveLine()).toMatch(/Your photos are saved/);
    expect(server.takeOver()).toBe("wait");
  }, 60_000);

  // Dec 23, 2026: Sel left the batch page after 8 s; 72 of 73 photos finished
  // uploading and every link was lost, so nothing ever finished that batch.
  it("left for Home while photos upload: every link is kept and the server finishes the batch", async () => {
    start({ queue: true, cardHang: true });
    shared.uploadMs = 150;
    setPendingPhotos("batch", batchFiles(6, 3, "last")); // 24 photos
    mount();
    await until(() => uploads.length >= 3 && uploads.length < 20, "some uploaded");
    leave();
    const latest = () => [...server.sessions.values()].at(-1)?.state as { photos?: Array<{ url?: string }> } | undefined;
    await until(() => (latest()?.photos ?? []).filter((p) => p.url).length === 24, "24 links on the server copy");
    await until(() => server.jobs.some((j) => j.kind === "group"), "sorting job queued");
    expect(uploads.length).toBe(24);
    expect(new Set(uploads).size).toBe(24); // none twice
    expect(server.takeOver()).toBe("run");
    expect((server.jobs.find((j) => j.kind === "group")!.input.photoUrls as string[]).length).toBe(24);
    expect(server.aiCalls).toBe(0);
  }, 60_000);

  it("left for Home in the middle of a pick, then back: nothing lost, drafts made once", async () => {
    start({ queue: true });
    shared.prepMs = 60;
    shared.uploadMs = 40;
    setPendingPhotos("batch", batchFiles(5, 3, "last")); // 20 photos
    mount();
    await until(() => uploads.length >= 2, "pick under way");
    leave();
    await settle(20, 3);
    mount(); // back before it's done
    await until(() => savedDrafts().length >= 5, "5 drafts", 30_000);
    await settle(20, 10);
    expect(server.drafts.size).toBe(5);
    expect(analyzeCalls().length).toBe(5);
    expect(uploads.length).toBeLessThanOrEqual(26); // 20 photos + at most the 6 under way when the page came back
    expect(server.takeOver()).not.toBe("run");
  }, 60_000);

  it("left, then new photos: the old batch still finishes by itself, the new one is its own", async () => {
    start({ queue: true, cardHang: true });
    shared.uploadMs = 150;
    setPendingPhotos("batch", batchFiles(5, 3, "last"));
    mount();
    await until(() => uploads.length >= 2, "first batch uploading");
    leave();
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => /last batch keeps going/.test(text()), "says so");
    await until(() => [...server.sessions.values()].some((s) => ((s.state as { photos?: Array<{ url?: string }> }).photos ?? []).filter((p) => p.url).length === 20), "old batch fully saved", 30_000);
    await until(() => [...server.sessions.values()].some((s) => ((s.state as { photos?: unknown[] }).photos ?? []).length === 6), "new batch separate", 30_000);
    expect(server.jobs.filter((j) => j.kind === "group").length).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it("left, taken off the Batches list, then new photos: the old batch is gone and nothing says otherwise", async () => {
    start({ queue: true, cardHang: true });
    shared.uploadMs = 30;
    setPendingPhotos("batch", batchFiles(5, 3, "last"));
    mount();
    await until(() => uploads.length >= 2, "first batch uploading");
    leave();
    await until(() => server.sessions.size === 1, "first batch saved");
    const { removeBatch } = await import("@/lib/batch-session-client");
    await removeBatch([...server.sessions.keys()][0]);
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => [...server.sessions.values()].some((s) => ((s.state as { photos?: unknown[] }).photos ?? []).length === 6), "new batch saved", 30_000);
    expect(text()).not.toMatch(/last batch/);
  }, 60_000);

  it("the server closed the batch this phone still holds (all listed, Dec 23): new photos start clean and it never comes back", async () => {
    start({ queue: true, cardHang: true });
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => [...server.sessions.values()].some((s) => ((s.state as { photos?: Array<{ url?: string }> }).photos ?? []).filter((p) => p.url).length === 9), "uploaded and saved");
    unmount();
    const [old] = [...server.sessions.keys()];
    Object.assign(server.sessions.get(old)!, { closed: true, state: {} });
    mount();
    await settle(20, 20);
    expect(host.querySelectorAll("img").length).toBe(0); // the old photos are not opened again
    unmount();
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => [...server.sessions.values()].some((s) => !s.closed && ((s.state as { photos?: unknown[] }).photos ?? []).length === 6), "new batch saved");
    expect(text()).not.toMatch(/last batch/);
  }, 60_000);

  it("500 photos in one pick: all drafts made, full-size pictures let go once uploaded", async () => {
    start({ analyzeMs: 1 });
    const made = new Set<string>();
    const mk = URL.createObjectURL, rv = URL.revokeObjectURL;
    URL.createObjectURL = (b: Blob) => { const u = mk(b); made.add(u); return u; };
    URL.revokeObjectURL = (u: string) => { made.delete(u); rv(u); };
    setPendingPhotos("batch", batchFiles(125, 3, "last")); // 500 photos
    mount();
    await until(() => savedDrafts().length >= 125, "125 drafts", 150_000);
    await settle(30, 60);
    expect(server.drafts.size).toBe(125);
    expect(uploads.length).toBe(new Set(uploads).size);
    const kept = (recovery.snap as { photos: Array<{ blob?: Blob }> }).photos.filter((p) => p.blob).length;
    expect(kept).toBe(0);
    expect(made.size).toBeLessThanOrEqual(520); // the small pictures only (was 1,000)
  }, 200_000);

  it("over 150 photos: every item's price lookup still gets its front photo (Dec 23: 16 of 21 didn't)", async () => {
    start({ analyzeMs: 60 });
    setPendingPhotos("batch", batchFiles(40, 3, "last")); // 160 photos
    mount();
    await until(() => savedDrafts().length >= 40, "40 drafts", 60_000);
    const sent = server.calls.filter((c) => c.path === "/api/analyze-batch").map((c) => {
      const g = (c.body as { groups: Array<{ images: Array<{ data?: string; url?: string }>; price?: { image?: string; imageUrl?: string } }> }).groups[0];
      const what = (d?: string, u?: string) => (d ? unb64(d) : decodeURIComponent(u ?? "").split("--").pop() ?? "");
      return { item: what(g.images[0].data, g.images[0].url).split(":")[1], price: what(g.price?.image, g.price?.imageUrl) };
    });
    expect(sent.length).toBe(40);
    expect(sent.filter((x) => x.price !== `ITEM:${x.item}:0`)).toEqual([]);
  }, 90_000);

  it("while photos are still uploading it says to keep the app open", async () => {
    start({ queue: true, cardHang: true });
    shared.uploadMs = 400;
    setPendingPhotos("batch", batchFiles(4, 3, "last"));
    mount();
    await until(() => /Keep Listflow open/.test(leaveLine()), "keep open");
    expect(leaveLine()).toMatch(/of 16 photos saved/);
    await until(() => /Safe to leave now/.test(leaveLine()), "then safe", 30_000);
  }, 60_000);

  it("time-grouped batch (SKU cards off): analysis starts while the groups are checked, Analyze reuses it (no double AI)", async () => {
    start({ analyzeMs: 20, speed: { autoStart: true, skuCardMode: "off" } });
    setPendingPhotos("batch", batchFiles(4, 2, "none"));
    mount();
    await until(() => buttons(/Make drafts/).length > 0, "Make drafts");
    await click(buttons(/Make drafts/)[0], "Make drafts");
    await until(() => buttons(/Analyze & price all/).length > 0, "group review");
    await until(() => server.aiCalls >= 4, "4 early analyses", 10_000);
    await settle(20, 10);
    await click(buttons(/Analyze & price all/)[0], "Analyze");
    await until(() => savedDrafts().length >= 4, "4 drafts");
    await settle(20, 10);
    expect(server.aiCalls).toBe(4); // early answers were used, nothing asked twice
  }, 60_000);

  it("reload after the batch (page left normally): recovered items keep their drafts, nothing re-analysed", async () => {
    start({ analyzeMs: 40 });
    setPendingPhotos("batch", batchFiles(8, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 8, "8 drafts");
    unmount(); // leaving the page flushes the recovery copy
    mount();
    await settle(30, 30);
    expect(server.drafts.size).toBe(8);
    expect(server.aiCalls).toBe(8);
    expect(/still to list/.test(text())).toBe(true);
  }, 60_000);

  it("closed after items were read but before their prices came: reopening prices them (Dec 23)", async () => {
    start({ priceHang: true });
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await settle(20, 45);
    unmount();
    server.setOpts({ priceHang: false });
    mount();
    await until(() => savedDrafts().every((d) => d.suggestedPrice === 24.99 && d.aiPriceSource === "comps"), "real prices on the drafts");
    expect(server.aiCalls).toBe(3);
    expect(server.drafts.size).toBe(3);
  }, 60_000);

  it("closed while drafts were being saved: saving again finds the same drafts, no doubles (Dec 23)", async () => {
    start({ uniqueSku: true });
    setPendingPhotos("batch", batchFiles(4, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 4, "4 drafts");
    await settle(20, 45);
    const copy = recovery.snap as { draftIds: Record<number, string> };
    unmount();
    recovery.snap = { ...copy, draftIds: {} }; // the answers never reached the phone copy
    server.sessions.clear();
    mount();
    await until(() => server.calls.filter((c) => c.path === "/api/drafts" && c.method === "POST").length >= 8, "all saved again");
    await settle(20, 20);
    expect(server.drafts.size).toBe(4);
    expect(savedDrafts().map((d) => d.customSku).sort()).toEqual(["2000", "2001", "2002", "2003"]);
  }, 60_000);

  // Regression (Dec 4): the recovery copy was a pure 750 ms debounce, never
  // written while a batch was busy. A tab killed mid-batch (no pagehide)
  // came back at the upload step: every item re-analysed + saved twice.
  it("tab KILLED mid-batch (no events): resumes from the last copy -- no full re-analysis", async () => {
    start({ analyzeMs: 900 });
    setPendingPhotos("batch", batchFiles(36, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 6, "6 drafts");
    await settle(20, 45); // ~0.9 s while the batch is still busy
    expect(server.drafts.size).toBeLessThan(36); // still mid-batch
    const hardCopy = JSON.parse(JSON.stringify(recovery.snap, (_k, v) => (v instanceof Blob ? undefined : v)));
    const aiBefore = server.aiCalls;
    const draftsBefore = server.drafts.size;
    unmount();
    recovery.snap = hardCopy; // what was on disk when the tab died (no pagehide, no flush)
    expect((hardCopy as { step: string }).step).toBe("results");
    const known = Object.keys((hardCopy as { draftIds: object }).draftIds).length;
    expect(known).toBeGreaterThanOrEqual(6);
    mount();
    await settle(30, 30);
    // Items that already had a draft are not re-analysed or saved again.
    expect(server.aiCalls - aiBefore).toBeLessThanOrEqual(36 - known);
    expect(server.drafts.size - draftsBefore).toBeLessThanOrEqual(36 - known);
  }, 60_000);

  // ---- auto-list (server queue on, Settings switch + AUTO_LIST_ENABLED both on) ----
  const autoOpts = { queue: true, autoListLive: true, speed: { autoStart: true, autoListReady: true } };
  const autoJobs = () => server.jobs.filter((j) => j.kind === "publish" && j.item_key.startsWith("auto-"));

  it("auto-list: Ready items get ONE server job each, Undo cancels it, the rest list once after the wait", async () => {
    start(autoOpts);
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => autoJobs().length >= 3, "3 auto-list jobs", 20_000);
    await settle(20, 10);
    expect(autoJobs().length).toBe(3);
    expect(server.count("/api/ebay/list")).toBeGreaterThanOrEqual(3); // eBay's own check ran first (verifyOnly)
    expect(server.ebayAddCalls).toBe(0); // nothing listed before the 10-minute wait
    const undo = buttons(/^Undo$/)[0];
    await click(undo, "Undo");
    await settle(20, 5);
    expect(autoJobs().filter((j) => j.status === "canceled").length).toBe(1);
    await server.runServerJobs(Date.now() + 11 * 60_000);
    await server.runServerJobs(Date.now() + 12 * 60_000);
    expect(server.ebayAddCalls).toBe(2);
  }, 60_000);

  // Regression (Dec 4): an edit during the wait dropped the page's countdown
  // but left the OLD server job in place; the server then skipped it ("you
  // edited it") and no new job was made -- the item sat on "Listing…" forever.
  it("auto-list: an edit during the wait replaces the server job; the edited item still lists exactly once", async () => {
    start(autoOpts);
    setPendingPhotos("batch", batchFiles(1, 2, "last"));
    mount();
    await until(() => autoJobs().length >= 1, "auto-list job");
    await settle(20, 5);
    await click(buttons(/^Everything$/)[0], "Everything"); // Ready items are folded to one line
    await settle(20, 3);
    const price = host.querySelector<HTMLInputElement>("#batch-0-price");
    expect(price).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(price, "29.99");
      price!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await until(() => autoJobs().some((j) => j.status === "queued") && autoJobs().some((j) => j.status === "canceled"), "old job canceled + new job queued", 20_000);
    await server.runServerJobs(Date.now() + 11 * 60_000);
    expect(server.ebayAddCalls).toBe(1);
    const listed = [...server.drafts.values()].find((d) => d.ebay_listing_id);
    expect(String(listed?.price ?? listed?.suggestedPrice ?? listed?.customPrice)).toMatch(/29\.99/);
  }, 60_000);

  it("auto-list OFF on the server (AUTO_LIST_ENABLED unset): nothing is ever scheduled or listed", async () => {
    start({ ...autoOpts, autoListLive: false });
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await settle(30, 20);
    expect(autoJobs().length).toBe(0);
    expect(server.ebayAddCalls).toBe(0);
    expect(server.calls.some((c) => c.path === "/api/ebay/list" && !(c.body as { verifyOnly?: boolean }).verifyOnly)).toBe(false);
  }, 60_000);

  // ---- in-app camera (Phase 3) ----
  async function shoot(scene: string, card = false) {
    (globalThis as { __cameraScene?: string }).__cameraScene = scene;
    const btn = host.querySelector(`button[aria-label="${card ? "Take the SKU photo" : "Take photo"}"]`) ?? document.querySelector(`button[aria-label="${card ? "Take the SKU photo" : "Take photo"}"]`);
    await click(btn ?? undefined, card ? "SKU card button" : "shutter");
    // The iPhone Camera app returns one photo to the hidden capture input.
    const input = document.querySelector<HTMLInputElement>('[data-testid="iphone-camera-input"]');
    expect(input).not.toBeNull();
    await act(async () => {
      Object.defineProperty(input!, "files", { value: [photo(scene, Date.now())], configurable: true });
      input!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle(5, 2);
  }
  async function openCamera() {
    await until(() => buttons(/Shoot with the batch camera/).length > 0, "camera button");
    await click(buttons(/Shoot with the batch camera/)[0], "camera");
    await until(() => !!document.querySelector('button[aria-label="Take photo"]'), `camera (dialog: ${!!document.querySelector('[aria-label="Batch camera"]')})`);
  }

  for (const order of ["last", "first"] as const) {
    // Regression (Dec 4): card FIRST in the camera gave each item the NEXT item's SKU
    // (every card after photos was taken as "ends this item").
    it(`camera, SKU card ${order.toUpperCase()}: each item gets its OWN SKU, cards never listing photos, analysed while shooting`, async () => {
      start();
      mount();
      await openCamera();
      for (let i = 0; i < 3; i++) {
        if (order === "first") await shoot(`CARD:${3000 + i}`, true);
        for (let k = 0; k < 2; k++) await shoot(`ITEM:${i}:${k}`);
        if (order === "last") await shoot(`CARD:${3000 + i}`, true);
      }
      expect(/Item 4|Item 3/.test(document.body.textContent ?? "")).toBe(true);
      await click(document.querySelector('button[aria-label="Done"]') ?? undefined, "Done");
      await until(() => savedDrafts().length >= 3, "3 drafts from the camera", 20_000);
      await settle(20, 5);
      const bySku = Object.fromEntries(savedDrafts().map((d) => [String(d.customSku ?? d.custom_sku), String(d.title ?? "")]));
      expect(Object.keys(bySku).sort()).toEqual(["3000", "3001", "3002"]);
      for (let i = 0; i < 3; i++) expect(bySku[String(3000 + i)]).toMatch(new RegExp(`Item ${i}$`));
      for (const c of analyzeCalls()) expect(JSON.stringify(c.body)).not.toMatch(/CARD/);
      expect(server.drafts.size).toBe(3);
    }, 60_000);
  }

  // ---- phone locks mid-batch (Phase 2 hand-off) ----
  it("phone locked mid-analysis: unfinished items go to the server once (beacon), the page never saves them too", async () => {
    start({ queue: true, analyzeMs: 700 });
    setPendingPhotos("batch", batchFiles(12, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 1 && server.count("/api/analyze-batch") >= 6, "analysis under way");
    await settle(20, 5);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await until(() => server.jobs.some((j) => j.kind === "analyze"), "items handed to the server");
    const handed = server.jobs.filter((j) => j.kind === "analyze");
    const pageDraftsAtHide = server.drafts.size;
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle(50, 60); // in-page answers for handed items arrive now and must be ignored
    expect(handed.length).toBeGreaterThan(0);
    expect(new Set(handed.map((j) => j.item_key)).size).toBe(handed.length); // once each
    expect(handed.every((j) => ((j.input as { photoUrls: string[] }).photoUrls ?? []).every((u) => !/CARD/.test(u)))).toBe(true);
    expect(handed.every((j) => /^\d+$/.test(String((j.input as { sku?: string }).sku)))).toBe(true); // the card's SKU travels along
    // Page drafts + server items = every item exactly once.
    expect(server.drafts.size + handed.length).toBe(12);
    expect(server.drafts.size).toBeGreaterThanOrEqual(pageDraftsAtHide);
    // Hiding again doesn't hand the same items over twice.
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle(20, 5);
    expect(server.jobs.filter((j) => j.kind === "analyze").length).toBe(handed.length);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  }, 60_000);

  // ---- no work lost (Dec 2026): server copy, backstops, resume, edit sync ----
  const backstops = () => server.jobs.filter((j) => j.kind === "analyze" && j.input.backstop);

  it("phone DIES mid-analysis: server copy + backstops; reopened on ANOTHER device the batch is back and the server finishes the rest", async () => {
    start({ queue: true, analyzeMs: 3000 });
    setPendingPhotos("batch", batchFiles(12, 2, "last"));
    mount();
    await until(() => backstops().length >= 8, "analysis under way, backstops waiting", 30_000);
    await until(() => [...server.sessions.values()].some((v) => ((v.state as { results?: unknown[] }).results ?? []).length === 12), "server copy written");
    // Backstops wait out the first minute and are hidden from the tray.
    expect(backstops().every((j) => j.run_after && Date.parse(j.run_after) > Date.now())).toBe(true);
    expect(((await (await server.route("GET", "/api/jobs", null)).json()) as { jobs: unknown[] }).jobs.length).toBe(0);
    await settle(20, 10);
    const draftsAtDeath = server.drafts.size;
    const aiAtDeath = server.aiCalls;
    unmount(); // the phone dies: no pagehide, no flush
    recovery.snap = null; // ...and it's another device: nothing in IndexedDB
    const sess = [...server.sessions.values()][0];
    expect(sess.closed).toBe(false);
    // The server: the page went quiet, so every backstop for an unfinished item runs (takes over).
    const done = new Set(sess.doneKeys);
    for (const j of backstops()) {
      if (done.has(j.item_key)) { j.status = "done"; continue; }
      delete j.input.backstop;
      j.status = "running";
    }
    const takenOver = server.jobs.filter((j) => j.kind === "analyze" && !j.input.backstop && j.status === "running").map((j) => j.item_key);
    expect(takenOver.length).toBeGreaterThan(0);
    mount();
    await until(() => /Finishing on the server/.test(text()), "taken-over items shown as finishing on the server", 20_000);
    await settle(30, 30);
    // Nothing the server took over is analysed again here; nothing is lost.
    expect(server.aiCalls - aiAtDeath).toBeLessThanOrEqual(12 - takenOver.length - draftsAtDeath + 2);
    expect(host.querySelectorAll('[data-testid="handed-off"]').length).toBe(takenOver.length);
    expect(server.drafts.size + takenOver.length).toBeGreaterThanOrEqual(12);
    // Each item exactly once: no page draft for a server item.
    expect(server.drafts.size + takenOver.length).toBeLessThanOrEqual(12);
  }, 90_000);

  it("reload mid-analysis (no server queue): unfinished items are analysed again here -- no endless spinner, nothing duplicated", async () => {
    start({ analyzeMs: 700 });
    setPendingPhotos("batch", batchFiles(14, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await settle(20, 10);
    const hardCopy = JSON.parse(JSON.stringify(recovery.snap, (_k, v) => (v instanceof Blob ? undefined : v)));
    unmount();
    recovery.snap = hardCopy;
    const pendingAtDeath = (hardCopy.results as Array<{ pending?: boolean }>).filter((r) => r?.pending).length;
    expect(pendingAtDeath).toBeGreaterThan(0);
    mount();
    await until(() => !/Analyzing item/.test(text()) && server.drafts.size >= 14, "every item finished", 40_000);
    await settle(30, 20);
    expect(server.drafts.size).toBe(14);
  }, 90_000);

  it("a batch killed before ANY item finished is still offered (was thrown away as 'nothing to finish')", async () => {
    start({ analyzeMs: 5000 });
    setPendingPhotos("batch", batchFiles(4, 2, "last"));
    mount();
    await until(() => (recovery.snap as { step?: string } | null)?.step === "results", "analysis started");
    await settle(20, 5);
    const hardCopy = JSON.parse(JSON.stringify(recovery.snap, (_k, v) => (v instanceof Blob ? undefined : v)));
    expect((hardCopy.results as Array<{ pending?: boolean }>).every((r) => r.pending)).toBe(true);
    unmount();
    recovery.snap = hardCopy;
    server = makeServer({ speed: { autoStart: true }, analyzeMs: 5 });
    vi.stubGlobal("fetch", server.fetchImpl);
    window.fetch = server.fetchImpl as unknown as typeof fetch;
    mount();
    await until(() => server.drafts.size >= 4, "all 4 items finished after the reload", 30_000);
  }, 60_000);

  it("review edits reach the draft without pressing Save (and survive a dead phone)", async () => {
    start();
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 2, "2 drafts");
    await settle(20, 5);
    const everything = buttons(/^Everything$/)[0];
    if (everything) await click(everything, "Everything");
    await settle(20, 3);
    const price = host.querySelector<HTMLInputElement>("#batch-1-price");
    expect(price).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(price, "41.50");
      price!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await until(() => savedDrafts().some((d) => String(d.suggestedPrice) === "41.5"), "edit written to the draft", 10_000);
    expect(server.drafts.size).toBe(2); // updated, never a second draft
  }, 60_000);

  it("tap to fix on the review card: brand and condition reach the draft and eBay's field (Dec 23)", async () => {
    start();
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    // One review screen: it opens by itself, no list to get past first.
    await until(() => !!host.querySelector('[data-testid="review-chips"]'), "review card by itself");
    await until(() => savedDrafts().length >= 2, "2 drafts");
    expect(host.querySelector('[data-testid="proof-sku"]')).not.toBeNull(); // the SKU photo beside the number
    const cond = host.querySelector<HTMLSelectElement>('select[aria-label="Condition"]')!;
    await act(async () => { cond.value = "Fair - notable flaws"; cond.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(host.querySelector<HTMLButtonElement>('[aria-label="Change brand"]')!, "brand chip");
    const input = host.querySelector<HTMLInputElement>('[data-testid="review-fact-edit"] input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Russell"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(buttons(/^Save$/)[0], "Save");
    await until(() => savedDrafts().some((d) => d.brand === "Russell" && d.condition === "Fair - notable flaws" && JSON.stringify(d.itemSpecifics ?? d.item_specifics).includes('"Brand":["Russell"]')), "fix written to the draft", 10_000);
    expect(server.drafts.size).toBe(2);
  }, 60_000);

  it("a title typed in the review or in the list is kept without tapping Done (Sel, Dec 24)", async () => {
    start();
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 2, "2 drafts");
    const type = (el: HTMLTextAreaElement | null, v: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, v);
      el!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const $ = <T extends Element>(q: string) => document.querySelector<T>(q);
    // Review card: type, then straight to Approve.
    await until(() => !!$('[data-testid="review-title"]'), "review card by itself");
    await click($<HTMLButtonElement>('[data-testid="review-title"]')!, "title");
    await type($('[data-testid="review-title-edit"] textarea'), "Title typed in the review");
    await click($<HTMLButtonElement>('[aria-label="Change brand"]')!, "brand chip");
    await act(async () => { const b = $<HTMLInputElement>('[data-testid="review-fact-edit"] input')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(b, "Russell"); b.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(buttons(/Approve/)[0], "Approve");
    await until(() => savedDrafts().some((d) => d.title === "Title typed in the review" && d.brand === "Russell"), "review title and brand in the draft", 10_000);
    expect($('[data-testid="review-title"]')!.textContent).not.toContain("Title typed in the review"); // on the next card
    await click(document.querySelector<HTMLButtonElement>('[aria-label="Previous item"]')!, "back one");
    expect($('[data-testid="review-title"]')!.textContent).toContain("Title typed in the review");
    await click(document.querySelector<HTMLButtonElement>('[aria-label="See all items"]')!, "See all");
    // List row: type and leave it open.
    await until(() => !!$('[data-testid="full-title"]'), "list row");
    const rows = document.querySelectorAll<HTMLButtonElement>('[data-testid="full-title"]');
    await click(rows[rows.length - 1], "row title");
    await type($('[data-testid="title-edit"] textarea'), "Title typed in the list");
    expect($('[data-testid="title-edit"]')).not.toBeNull(); // the row stays put
    await until(() => savedDrafts().some((d) => d.title === "Title typed in the list"), "list title in the draft", 10_000);
    expect(savedDrafts().map((d) => d.title).sort()).toEqual(["Title typed in the list", "Title typed in the review"]);
  }, 60_000);

  it("See all shows the list, and the review doesn't jump back over it (Dec 23)", async () => {
    start();
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => !!host.querySelector('[data-testid="review-chips"]'), "review card by itself");
    await click(host.querySelector<HTMLButtonElement>('[aria-label="See all items"]')!, "See all");
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await settle(20, 5);
    expect(host.querySelector('[data-testid="review-chips"]')).toBeNull();
    expect(host.querySelector('[data-testid="results-body"]')).not.toBeNull();
  }, 60_000);

  // ---- items that didn't list (Sel, Dec 30) ----
  const OLD = "00000000-0000-4999-8000-000000000001";
  const approveAll = async (n: number) => {
    for (let k = 0; k < n; k++) { await until(() => buttons(/Approve/).length > 0, `card ${k + 1}`); await click(buttons(/Approve/)[0], "Approve"); await settle(5, 5); }
  };
  it("a SKU the seller confirmed always lists, even when the database refuses to save it twice", async () => {
    start({ uniqueSku: "strict", liveSkus: ["2001"], speed: { autoStart: true, skuCardMode: "last" }, refuse: (d, b) => ((d.customSku === "2001" || (b.customSku === "2001" && b.confirmSkuDuplicate)) || d.customSku ? null : "This item has no SKU. Type the number from its SKU photo, then list it.") });
    server.drafts.set(OLD, { id: OLD, customSku: "2001", ebay_listing_id: "9", updated_at: new Date().toISOString() });
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 4, "3 drafts");
    await settle(20, 20);
    await approveAll(3);
    // The one with no SKU comes back with its problem instead of an empty page.
    await until(() => !!document.querySelector('[data-testid="problem-sku"]'), "problem card");
    expect(text()).not.toContain("All reviewed");
    await click(document.querySelector<HTMLButtonElement>('[data-testid="review-sku-suggest"]')!, "Use 2001");
    await until(() => /SKU 2001/.test(document.querySelector('[data-testid="review-sku"]')?.textContent ?? ""), "SKU kept on the card");
    await settle(20, 60); // the edit sync runs and must not drop it
    expect(document.querySelector('[data-testid="review-sku"]')!.textContent).toContain("SKU 2001");
    const again = [...buttons(/List it now/), ...buttons(/Approve/)][0];
    await click(again, "approve again");
    if (buttons(/List now \(3\)/).length) await click(buttons(/List now \(3\)/)[0], "List now");
    else { await until(() => buttons(/List now \(\d\)/).length > 0, "end page"); await click(buttons(/List now \(\d\)/)[0], "List now"); }
    await until(() => server.ebayListings.size >= 3, "all 3 listed", 20_000);
    const sent = server.calls.filter((c) => c.path === "/api/ebay/list" && (c.body as { customSku?: string }).customSku === "2001");
    expect(sent.length).toBeGreaterThan(0);
  }, 60_000);

  it("eBay refuses one: the done page says which and why, Fix opens it, List it now lists it", async () => {
    let bad = true;
    start({ refuse: (d) => (bad && d.customSku === "2001" ? "This title has a word eBay doesn't allow." : null) });
    setPendingPhotos("batch", batchFiles(3, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await settle(20, 20);
    await approveAll(3);
    await until(() => buttons(/List now \(3\)/).length > 0, "end page");
    await click(buttons(/List now \(3\)/)[0], "List now");
    await until(() => !!document.querySelector('[data-testid="batch-done-problems"]'), "done page with the reason", 20_000);
    expect(document.querySelector('[data-testid="batch-done-problems"]')!.textContent).toContain("a word eBay doesn't allow");
    await click(buttons(/Fix 1 item/)[0], "Fix 1 item");
    await until(() => !!document.querySelector('[data-testid="problem-box"]'), "problem card");
    expect(document.querySelector('[data-testid="problem-box"]')!.textContent).toContain("a word eBay doesn't allow");
    // Still there after a reload.
    await settle(20, 45);
    unmount(); mount();
    await until(() => !!document.querySelector('[data-testid="batch-done-problems"], [data-testid="problem-box"]'), "problem after a reload", 20_000);
    if (!document.querySelector('[data-testid="problem-box"]')) { await click(buttons(/Fix 1 item/)[0], "Fix"); await until(() => !!document.querySelector('[data-testid="problem-box"]'), "problem card"); }
    bad = false;
    await click(buttons(/List it now/)[0], "List it now");
    await until(() => server.ebayListings.size >= 3, "listed", 20_000);
    await until(() => /3 listed/.test(text()), "done");
  }, 60_000);

  // ---- templates (Settings -> Listing speed) ----
  it("templates: the item type's fixed specifics fill empty ones (AI wins) and its floor % sets the floor", async () => {
    start({ speed: { autoStart: true, templates: { "t-shirt": { floorPercent: 70, specifics: { Department: "Unisex Adults", Theme: "Sports" } } } } });
    setPendingPhotos("batch", batchFiles(2, 2, "last"));
    mount();
    await until(() => savedDrafts().length >= 2, "2 drafts");
    await click(buttons(/List \d+ ready now/i)[0], "List all");
    await until(() => server.ebayListings.size >= 2, "listed");
    for (const d of savedDrafts()) {
      const blob = JSON.stringify(d);
      expect(blob).toMatch(/"Theme":\["Sports"\]/); // empty -> filled from the template
      expect(blob).toMatch(/"Department":\["Men"\]/); // the AI's reading wins
      expect(Number(d.bestOfferFloor ?? d.best_offer_floor)).toBe(16.99); // 70% of 24.99, down to .99 (the default 80% would be 19.99)
    }
  }, 60_000);
});

