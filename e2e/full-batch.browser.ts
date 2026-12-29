// One full batch in a real browser (review plan item 9): 200 photos picked at
// once, a slow and flaky connection, the app closed half way, reopened,
// reviewed and listed. The page, the photo work and the phone's own storage
// are real; Supabase, the AI and eBay are the fakes from batch-flow.harness.ts,
// so nothing is ever sent or listed for real.
//
// Run: npm run build:fake && npm run test:browser
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { b64, makeServer } from "@/app/batch-upload/batch-flow.harness";
import { makePhoto, readPhoto, withTime, type Shot } from "./coded-photos";

const ITEMS = Number(process.env.BATCH_ITEMS ?? 50), PER_ITEM = 3; // + one SKU card each = 200 photos
const PHOTOS = ITEMS * (PER_ITEM + 1);
const t00 = Date.now();
const step = (what: string) => console.log(`[browser] ${((Date.now() - t00) / 1000).toFixed(1)} s: ${what}`);
const PORT = 4311, APP = `http://127.0.0.1:${PORT}`, SUPABASE_PORT = 5511;
const USER = { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "seller@example.com" };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const env = Object.fromEntries(readFileSync("e2e/fake.env", "utf8").split("\n").filter((l) => /^[A-Z]/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

let app: ChildProcess, db: http.Server, browser: Browser, context: BrowserContext, reader: Page, dir: string;
let runner: ReturnType<typeof setInterval>;
const server = makeServer({ queue: true, uniqueSku: true, analyzeMs: 400, speed: { autoStart: true } });
const stored = new Map<string, string>(); // storage path -> what the photo shows
const uploadsOk: string[] = [];
let uploadTries = 0;
const pageErrors: string[] = [];

const seen = new Map<string, Promise<string>>();
function show(jpeg: Buffer): Promise<string> {
  const id = createHash("sha1").update(jpeg).digest("hex");
  if (!seen.has(id)) seen.set(id, readPhoto(reader, jpeg).then((s) => (s.card ? `CARD:${2000 + s.item}` : `ITEM:${s.item}:${s.k}`)));
  return seen.get(id)!;
}

/** The harness reads photos as text: turn every real picture or link in a request into what it shows. */
async function inWords(images: Array<{ data?: string; url?: string }>) {
  return Promise.all(images.map(async (im) => ({ ...im, url: undefined, data: b64(im.data ? await show(Buffer.from(im.data.split(",").pop()!, "base64")) : shownAt(im.url!)) })));
}
function shownAt(url: string): string {
  const name = decodeURIComponent(url.split("?")[0].split("/").pop()!);
  const what = [...stored].find(([k]) => k.endsWith(name))?.[1];
  if (!what) throw new Error(`the app sent a photo that was never uploaded: ${url}`);
  return what;
}

async function onUpload(route: Route) {
  const req = route.request();
  if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
  await wait(250);
  if (++uploadTries % 13 === 0) return route.abort("connectionreset"); // weak signal
  const name = new URL(req.url()).pathname;
  const headers = { "access-control-allow-origin": "*", "content-type": "application/json" };
  if (stored.has(name)) return route.fulfill({ status: 409, headers, body: JSON.stringify({ statusCode: "409", error: "Duplicate", message: "The resource already exists" }) });
  const raw = req.postDataBuffer()!;
  // supabase-js sends a Blob as multipart form data: the picture starts at the JPEG marker.
  const jpeg = raw.subarray(raw.indexOf(Buffer.from([0xff, 0xd8, 0xff])), raw.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2);
  stored.set(name, await show(jpeg));
  uploadsOk.push(name);
  return route.fulfill({ status: 200, headers, body: JSON.stringify({ Key: name }) });
}

async function onApi(route: Route) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname;
  if (p.startsWith("/api/photos/")) return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"/>' });
  if (p === "/api/ebay/photo-copy") return route.fulfill({ json: { ok: true } });
  await wait(120);
  let body: unknown = null;
  try { body = JSON.parse(req.postData() ?? "null"); } catch { /* not JSON */ }
  const b = body as { images?: Array<{ data?: string }>; urls?: string[]; groups?: Array<{ images: Array<{ data?: string; url?: string }> }> } | null;
  if (b?.urls && !b.images) b.images = await inWords(b.urls.map((url) => ({ url }))) as never;
  else if (b?.images) b.images = await inWords(b.images);
  if (b?.groups) for (const g of b.groups) g.images = await inWords(g.images);
  server.calls.push({ method: req.method(), path: p + u.search, body, at: Date.now() });
  const res = await server.route(req.method(), p + u.search, body);
  const out = await res.json();
  if (p === "/api/jobs") out.batches ??= []; // the real route always sends it
  return route.fulfill({ status: res.status, json: out });
}

async function openApp(): Promise<Page> {
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.route("**/api/**", onApi);
  await page.route("**/storage/v1/**", onUpload);
  // The page asks for its settings once its scripts run: only then can it take photos.
  const alive = page.waitForResponse((r) => r.url().includes("/api/settings/speed"));
  await page.goto(`${APP}/batch-upload`, { waitUntil: "load" });
  await alive;
  return page;
}

async function until(what: string, ok: () => boolean | Promise<boolean>, page: Page, ms = Number(process.env.BATCH_WAIT_MS ?? 120_000)) {
  const t0 = Date.now();
  while (!(await ok())) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for: ${what}\n${(await page.locator("body").innerText()).slice(0, 1500)}`);
    await wait(200);
  }
  step(what);
}

beforeAll(async () => {
  db = http.createServer((q, r) => {
    r.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*" });
    r.end(q.url?.startsWith("/auth/v1/user") ? JSON.stringify(USER) : q.url?.includes("jwks") ? '{"keys":[]}' : "[]");
  }).listen(SUPABASE_PORT, "127.0.0.1");
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"], { env: { ...process.env, ...env }, stdio: "inherit" });
  for (let i = 0; i < 100; i++) { if (await fetch(`${APP}/login`).then((r) => r.ok, () => false)) break; await wait(200); }

  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, bypassCSP: true });
  const now = Math.floor(Date.now() / 1000);
  const part = (x: unknown) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
  const token = [part({ alg: "HS256", typ: "JWT" }), part({ sub: USER.id, email: USER.email, role: USER.role, aud: USER.aud, iat: now, exp: now + 36_000 }), part("sig")].join(".");
  await context.addCookies([{ name: "sb-127-auth-token", url: APP, value: `base64-${part({ access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 36_000, expires_at: now + 36_000, user: USER })}` }]);
  reader = await context.newPage();
  dir = mkdtempSync(path.join(tmpdir(), "listflow-photos-"));
  runner = setInterval(() => { void server.runServerJobs(); }, 300); // the server's queue worker
});

afterAll(async () => {
  clearInterval(runner);
  await browser?.close();
  app?.kill();
  db?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

it("200 photos on a weak connection, closed half way, reopened, reviewed and listed", async () => {
  const shots: Shot[] = [];
  for (let item = 0; item < ITEMS; item++) {
    for (let k = 0; k < PER_ITEM; k++) shots.push({ card: false, item, k });
    shots.push({ card: true, item, k: 0 });
  }
  const files: string[] = [];
  const t0 = Date.UTC(2026, 11, 4, 15);
  for (const [i, s] of shots.entries()) {
    const f = path.join(dir, `IMG_${String(i).padStart(4, "0")}.jpg`);
    writeFileSync(f, withTime(await makePhoto(reader, s), t0 + i * 3_017 + s.item * 40_000));
    files.push(f);
  }

  step(`${files.length} photos made`);
  const pick = async (p: Page) => {
    const [picker] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("button", { name: /Choose from camera roll/ }).click()]);
    await picker.setFiles(files);
  };

  // Pick all 200 at once; the app is closed while they're still being added.
  let page = await openApp();
  await pick(page);
  await until("a third of the photos uploaded", () => uploadsOk.length >= PHOTOS * 0.3, page);
  expect(uploadsOk.length).toBeLessThan(PHOTOS); // really closed half way
  await page.close();
  await wait(1000);

  // Reopened: what was ready is kept; the same pick again adds only the rest.
  page = await openApp();
  await until("the note about the unfinished pick", () => page.getByText(/Listflow was closed while adding photos/).isVisible(), page);
  await pick(page);
  await until("a third of the items read", () => server.drafts.size >= ITEMS * 0.3, page);
  expect(server.drafts.size).toBeLessThan(ITEMS);
  await page.close();
  await wait(1000);

  // Closed again while items are being read: it goes on by itself.
  page = await openApp();
  await until("every item saved as a draft", () => server.drafts.size >= ITEMS, page);
  await until("the review to open by itself", () => page.locator('[data-testid="review-scroll"]').isVisible(), page);

  // Every item: its own SKU, its own photos, nothing missing or doubled.
  await until("every photo saved with its item", () => [...server.drafts.values()].every((d) => ((d.photoUrls ?? d.photo_urls) as string[] | undefined)?.length === PER_ITEM), page);
  for (const d of server.drafts.values()) {
    const item = Number(d.customSku ?? d.custom_sku) - 2000;
    const photos = (d.photoUrls ?? d.photo_urls) as string[];
    expect(photos.map(shownAt).sort()).toEqual([0, 1, 2].map((k) => `ITEM:${item}:${k}`));
  }
  expect(new Set([...server.drafts.values()].map((d) => d.customSku ?? d.custom_sku)).size).toBe(ITEMS);
  expect(server.drafts.size).toBe(ITEMS);
  // Nothing sent twice, except the last second or two before the app was closed.
  // ("-orig" = the untouched copy kept next to an auto-fixed photo.)
  expect(uploadsOk.filter((n) => !n.includes("-orig")).length).toBeLessThanOrEqual(PHOTOS * 1.25);

  // See all, wait for the last prices, then list everything.
  await page.getByRole("button", { name: /See all/ }).click();
  await until("every item Ready", () => page.getByText(`${ITEMS} items · ${ITEMS} ready`).isVisible(), page);
  await page.getByRole("button", { name: /^List (all|\d+ ready)/i }).first().click();
  await page.getByRole("button", { name: "List now", exact: true }).click();
  await until("every item on eBay", () => server.ebayListings.size >= ITEMS, page);
  await wait(1500);
  expect(server.ebayAddCalls).toBe(ITEMS); // one listing per item
  expect(pageErrors).toEqual([]);
});
