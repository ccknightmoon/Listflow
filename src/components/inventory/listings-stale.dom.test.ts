// @vitest-environment happy-dom
// Inventory → Live, stale view (Dec 2026 fix): age chips with counts, the
// bulk "Lower prices" button acts on exactly what's shown, and "Undo last
// price change" puts the old prices back. Real ListingsView in a DOM; every
// /api call is a fake (nothing reaches eBay).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";

const h = vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  return {
    confirmAnswer: true,
    tasks: [] as Array<{ id: string; note?: string; run: () => Promise<unknown> }>,
  };
});
vi.mock("@/lib/confirm", () => ({ confirmAction: vi.fn(async () => h.confirmAnswer), registerConfirmHost: vi.fn() }));
vi.mock("@/lib/publish-queue", () => ({ getPublishQueue: () => ({ enqueueTask: (t: { id: string; note?: string; run: () => Promise<unknown> }) => h.tasks.push(t) }) }));
vi.mock("@/components/RefreshListingsBulk", () => ({ default: () => null }));
vi.mock("@/lib/use-is-desktop", () => ({ useIsDesktop: () => false }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));

import ListingsView from "./ListingsView";

const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY - 3_600_000).toISOString();
// Ages 5, 40, 75, 100, 200 days; one jacket at 100 days, watchers vary.
const LISTINGS = [
  { listingId: "110000000001", title: "Fresh Polo", price: 20, startTime: ago(5), watchCount: 0 },
  { listingId: "110000000002", title: "Wool Sweater", price: 30, startTime: ago(40), watchCount: 2 },
  { listingId: "110000000003", title: "Denim Shirt", price: 25, startTime: ago(75), watchCount: 0 },
  { listingId: "110000000004", title: "Leather Jacket", price: 100, startTime: ago(100), watchCount: 0, offerFloor: 85 },
  { listingId: "110000000005", title: "Old Hoodie", price: 40, startTime: ago(200), watchCount: 3 },
].map((l) => ({ thumbnail: null, sku: null, endTime: null, status: "active", draftId: null, costBasis: null, ...l }));

let root: Root;
let host: HTMLDivElement;
let priceChange: unknown = null;
let available = true;
let posted: unknown[] = [];
let patched: unknown[] = [];
let updates: Array<Record<string, unknown>> = [];

const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
  h.tasks = []; h.confirmAnswer = true; posted = []; patched = []; updates = []; priceChange = null; available = true;
  localStorage.clear();
  window.history.replaceState(null, "", "/inventory?status=live");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith("/api/ebay/store")) return json({ listings: LISTINGS, activeTotal: LISTINGS.length, unsoldTotal: 0 });
    if (u.startsWith("/api/ebay/inventory")) return json({ listings: [] });
    if (u.startsWith("/api/ebay/price-changes")) {
      if (init?.method === "POST") { posted.push(JSON.parse(String(init.body))); return json({ available }); }
      if (init?.method === "PATCH") { patched.push(JSON.parse(String(init.body))); return json({ available, undone: true }); }
      return json({ available, change: priceChange });
    }
    if (u.startsWith("/api/ebay/update-price")) { updates.push(JSON.parse(String(init?.body))); return json({ success: true }); }
    return json({});
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ""; });

async function flush() { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); }
const byTestId = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const chip = (label: RegExp) => [...host.querySelectorAll('[aria-label="Listed at least"] button')].find((b) => label.test(b.textContent ?? "")) as HTMLButtonElement | undefined;
async function render() { act(() => root.render(createElement(ListingsView))); await flush(); }
async function click(el: Element | null | undefined) { await act(async () => (el as HTMLElement).click()); await flush(); }
async function type(el: HTMLInputElement, v: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}

describe("Inventory → Live: stale age chips", () => {
  it("the Inventory entry opens at 90+ (Oldest first) and the bulk button names the exact count", async () => {
    await render();
    expect(byTestId("stale-entry")?.textContent).toContain("2 listed 90+ days");
    await click(byTestId("stale-entry"));
    expect(chip(/^30\+/)?.textContent).toContain("30+ days · 4");
    expect(chip(/^60\+/)?.textContent).toContain("60+ days · 3");
    expect(chip(/^90\+/)?.textContent).toContain("90+ days · 2");
    expect(chip(/^180\+/)?.textContent).toContain("180+ days · 1");
    expect(chip(/^90\+/)?.getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("bulk-lower")?.textContent?.trim()).toBe("Lower prices on 2 listed 90+ days");
    expect((host.querySelector('select[aria-label="Sort"]') as HTMLSelectElement).value).toBe("oldest");
    // Oldest first: the 200-day hoodie leads.
    expect(host.textContent!.indexOf("Old Hoodie")).toBeLessThan(host.textContent!.indexOf("Leather Jacket"));
    expect(host.textContent).not.toContain("Denim Shirt");
  });

  it("chips, search and 0-watchers narrow the bulk set (and the chip counts)", async () => {
    await render();
    await click(byTestId("stale-entry"));
    await click(chip(/^30\+/));
    expect(byTestId("bulk-lower")?.textContent?.trim()).toBe("Lower prices on 4 listed 30+ days");
    const zero = [...host.querySelectorAll("label")].find((l) => /0 watchers/.test(l.textContent ?? ""))!.querySelector("input")!;
    await click(zero);
    expect(byTestId("bulk-lower")?.textContent?.trim()).toBe("Lower prices on 2 listed 30+ days, 0 watchers");
    expect(chip(/^30\+/)?.textContent).toContain("30+ days · 2");
    await type(host.querySelector('input[type="search"]') as HTMLInputElement, "jacket");
    expect(byTestId("bulk-lower")?.textContent?.trim()).toBe("Lower prices on 1 listed 30+ days, 0 watchers matching “jacket”");
  });

  it("custom minimum days", async () => {
    await render();
    await click(byTestId("stale-entry"));
    await click(chip(/^Custom/));
    await type(host.querySelector('input[aria-label="Minimum days listed"]') as HTMLInputElement, "150");
    expect(byTestId("bulk-lower")?.textContent?.trim()).toBe("Lower prices on 1 listed 150+ days");
    expect(chip(/^Custom/)?.textContent).toContain("Custom · 1");
  });

  it("Home's Stale listings link keeps 30+ and shows the chips", async () => {
    window.history.replaceState(null, "", "/inventory?status=live&filter=stale");
    await render();
    expect(chip(/^30\+/)?.getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("bulk-lower")?.textContent?.trim()).toBe("Lower prices on 4 listed 30+ days");
  });

  it("bulk sheet: −10% by default, per-item minimum shown, the cut stays above the Best Offer floor and is undoable", async () => {
    await render();
    await click(byTestId("stale-entry"));
    await click(byTestId("bulk-lower"));
    const sheet = document.body.textContent ?? "";
    expect(sheet).toContain("Lower 2 prices");
    expect(byTestIdDoc("floor-default")?.textContent).toMatch(/Best Offer floor \(1 item\), otherwise 80% of its current price \(1 item\)/);
    expect(byTestIdDoc("biggest-changes")?.textContent).toContain("Leather Jacket$100.00 → $90.00");
    const apply = [...document.querySelectorAll("button")].find((b) => /^Lower 2 prices$/.test(b.textContent ?? ""))!;
    await act(async () => apply.click());
    await flush();
    expect(h.tasks.map((t) => [t.id, t.note])).toEqual([
      ["price:110000000005", "$40.00 → $36.00"],
      ["price:110000000004", "$100.00 → $90.00"],
    ]);
    for (const t of h.tasks) await act(async () => { await t.run(); });
    expect(updates.every((u) => u.keepAboveOfferFloor === true)).toBe(true);
    expect(updates.find((u) => u.listingId === "110000000004")?.minPrice).toBe(85.01);
    expect(updates.find((u) => u.listingId === "110000000005")?.minPrice).toBe(32);
    expect((posted[0] as { items: unknown[] }).items).toHaveLength(2);
    await flush();
    expect(byTestId("undo-price-change")?.textContent).toMatch(/Undo last price change \(2 ·/);

    // Undo puts both back to their old prices.
    h.tasks = []; updates = [];
    await click(byTestId("undo-price-change"));
    expect(h.tasks.map((t) => t.note)).toEqual(["Undo: $36.00 → $40.00", "Undo: $90.00 → $100.00"]);
    for (const t of h.tasks) await act(async () => { await t.run(); });
    expect(updates.map((u) => [u.listingId, u.price])).toEqual([["110000000005", "40.00"], ["110000000004", "100.00"]]);
    expect(patched).toHaveLength(1);
    expect(byTestId("undo-price-change")).toBeNull();
  });

  it("undo from another device skips listings whose price changed since", async () => {
    priceChange = {
      id: "6f1d2c3b-1111-4222-8333-944455556666",
      createdAt: new Date(Date.now() - 2 * DAY).toISOString(),
      items: [
        { listingId: "110000000005", title: "Old Hoodie", from: 45, to: 40 }, // still 40 → restore
        { listingId: "110000000004", title: "Leather Jacket", from: 120, to: 108 }, // now 100 → skip
      ],
    };
    await render();
    expect(byTestId("undo-price-change")).not.toBeNull();
    await click(byTestId("undo-price-change"));
    expect(h.tasks.map((t) => t.note)).toEqual(["Undo: $40.00 → $45.00"]);
  });

  it("no undo after 7 days", async () => {
    priceChange = { id: "6f1d2c3b-1111-4222-8333-944455556666", createdAt: new Date(Date.now() - 8 * DAY).toISOString(), items: [{ listingId: "110000000005", title: "x", from: 45, to: 40 }] };
    await render();
    expect(byTestId("undo-price-change")).toBeNull();
  });
});

function byTestIdDoc(id: string) { return document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null; }
