// @vitest-environment happy-dom
// End-to-end tests of the REAL /batch-upload page (speed stack, Dec 4, 2026):
// photos in -> SKU cards found -> streamed analysis -> review -> List all,
// with AI, eBay and Supabase faked (see batch-flow.harness.ts). iPhone 13/14
// viewport (390x844). Nothing here talks to a network.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { makeServer, installBrowserStubs, batchFiles, b64, photo } from "./batch-flow.harness";

// ---- module fakes (only what happy-dom can't do) ----
const shared = vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fake.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_fake";
  return { uploads: [] as string[], uploadMs: 2, recovery: { snap: null as unknown } };
});
const uploads = shared.uploads;
vi.mock("@/lib/storage", async (orig) => {
  const real = await orig<typeof import("@/lib/storage")>();
  return {
    ...real,
    uploadThumbnail: vi.fn(async (src: unknown, opts: { key?: string } = {}) => {
      await new Promise((r) => setTimeout(r, shared.uploadMs));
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
  processPhoto: vi.fn(async (file: Blob) => ({
    blob: new Blob([await file.text()], { type: "image/jpeg" }), original: null, width: 1200, height: 1600, changed: false,
    params: { brightness: 1, contrast: 1, saturation: 1 }, score: 0.5, hash: null,
    thumb: new Blob([await file.text()], { type: "image/jpeg" }), // same content: grouping/AI fakes read it
  })),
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
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }), usePathname: () => "/batch-upload", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/confirm", () => ({ confirmAction: vi.fn(async () => true), registerConfirmHost: vi.fn() }));

import { setPendingPhotos } from "@/lib/pending-photos";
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
function unmount() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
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
    expect(server.maxInflightAi).toBeLessThanOrEqual(6);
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

  it("missed SKU card, look unknown: the self-check flags the long pause, nothing starts by itself, Split it fixes it", async () => {
    start({ noLooks: true });
    const files: File[] = [];
    let t = Date.UTC(2026, 11, 11, 15);
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 4; k++) { files.push(photo(`ITEM:${i}:${k}`, t)); t += 5_000; }
      if (i !== 0) { files.push(photo(`CARD:${2000 + i}`, t)); t += 5_000; } // item 0's card was never shot
      t += 150_000;
    }
    setPendingPhotos("batch", files);
    mount();
    await until(() => !!host.querySelector('[data-testid="split-suspects"]'), "split self-check");
    await settle(20, 5);
    expect(savedDrafts().length).toBe(0); // not started by itself
    expect(text()).toMatch(/Item 1: a long pause in the middle/);
    await click(buttons(/^Split it$/)[0], "Split it");
    await until(() => !host.querySelector('[data-testid="split-suspects"]'), "flag cleared");
    await click(buttons(/Analyze & price all/)[0], "Analyze");
    await until(() => savedDrafts().length >= 3, "3 drafts");
    await settle(20, 10);
    const skus = savedDrafts().map((d) => String(d.customSku ?? d.custom_sku ?? ""));
    expect(skus.filter((x) => x === "2001" || x === "2002").sort()).toEqual(["2001", "2002"]);
    for (const c of analyzeCalls()) {
      const imgs = (c.body as { groups: Array<{ images: Array<{ data?: string; url?: string }> }> }).groups[0].images;
      const items = new Set(imgs.map((im) => /ITEM:(\d+)/.exec(im.data ? Buffer.from(im.data, "base64").toString() : decodeURIComponent(String(im.url)))?.[1] ?? "?"));
      expect(items.size).toBe(1);
    }
  }, 60_000);

  it("missed SKU card between two different items (Dec 12 rules): split by itself, numbered, waits for a look, then lists right", async () => {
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
    await until(() => !!host.querySelector('[data-testid="auto-fixes"]'), "auto-fix note");
    await settle(20, 5);
    expect(savedDrafts().length).toBe(0); // anything fixed by itself gets a look first
    await click(buttons(/Analyze & price all/)[0], "Analyze");
    await until(() => savedDrafts().length >= 3, "3 drafts", 30_000);
    await settle(20, 5);
    const skus = savedDrafts().map((d) => String(d.customSku ?? d.custom_sku)).sort();
    expect(skus).toEqual(["2000", "2001", "2002"]);
    for (const c of analyzeCalls()) {
      const imgs = (c.body as { groups: Array<{ images: Array<{ data?: string; url?: string }> }> }).groups[0].images;
      const items = new Set(imgs.map((im) => /ITEM:(\d+)/.exec(im.data ? Buffer.from(im.data, "base64").toString() : decodeURIComponent(String(im.url)))?.[1] ?? "?"));
      expect(items.size).toBe(1);
    }
  }, 60_000);

  it("a photo that only LOOKS out of place is never moved by itself: flagged, nothing starts", async () => {
    start();
    const files: File[] = [];
    let t = Date.UTC(2026, 11, 12, 16);
    // Item 1's front photo was shot at the end of item 0, with no pause: only the look says so.
    const shots = [["ITEM:0:0", "ITEM:0:1", "ITEM:0:2", "ITEM:1:0", "CARD:2000"], ["ITEM:1:0:again", "ITEM:1:1", "ITEM:1:3", "CARD:2001"], ["ITEM:2:0", "ITEM:2:1", "CARD:2002"]];
    for (const item of shots) { for (const s of item) { files.push(photo(s, t)); t += 3_000; } t += 40_000; }
    setPendingPhotos("batch", files);
    mount();
    await until(() => !!host.querySelector('[data-testid="split-suspects"]'), "flagged");
    await settle(20, 5);
    expect(savedDrafts().length).toBe(0);
    expect(text()).toMatch(/Item 1: this photo looks like Item 2/);
    expect(host.querySelector('[data-testid="auto-fixes"]')).toBeNull();
  }, 60_000);

  it("missed SKU card + long pause + two different items: split by itself with Undo, waits for the missing SKU", async () => {
    start();
    const files: File[] = [];
    let t = Date.UTC(2026, 11, 11, 15);
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 4; k++) { files.push(photo(`ITEM:${i}:${k}`, t)); t += 5_000; }
      if (i !== 0) { files.push(photo(`CARD:${2000 + i}`, t)); t += 5_000; }
      t += 150_000;
    }
    setPendingPhotos("batch", files);
    mount();
    await until(() => !!host.querySelector('[data-testid="auto-fixes"]'), "auto-fix note");
    await settle(20, 5);
    expect(savedDrafts().length).toBe(0); // item 1 has no SKU yet: waits
    expect(text()).toMatch(/Fixed 1 spot by itself/);
    expect(text()).toMatch(/Split into Items 1 and 2/);
    await click(host.querySelector('[data-testid="auto-fixes-undo"]') as HTMLElement, "Undo");
    await until(() => !host.querySelector('[data-testid="auto-fixes"]') && !!host.querySelector('[data-testid="split-suspects"]'), "undone, flag back");
    expect(text()).toMatch(/Item 1 · 8 photos/);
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
    expect(server.maxInflightAi).toBeLessThanOrEqual(6);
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
    const before = server.aiCalls;
    const inflightBefore = server.maxInflightAi;
    await click(buttons(/6 couldn't be read · Retry/)[0], "Retry failed");
    await until(() => savedDrafts().length >= 8, "all 8 drafts");
    expect(server.aiCalls - before).toBe(6);
    expect(server.maxInflightAi).toBeGreaterThanOrEqual(Math.min(2, inflightBefore || 2));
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

  it("time-grouped batch: analysis starts while the groups are checked, Analyze reuses it (no double AI)", async () => {
    start({ analyzeMs: 20 });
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
    const btn = host.querySelector(`button[aria-label="${card ? "Shoot the SKU card" : "Take photo"}"]`) ?? document.querySelector(`button[aria-label="${card ? "Shoot the SKU card" : "Take photo"}"]`);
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

