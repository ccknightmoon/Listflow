// @vitest-environment happy-dom
// Review queue keeps its place when items finish mid-review (Dec 2026 fix)
// and edits stay in the app (no new tab).
import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
import ReviewQueue from "./ReviewQueue";
import type { ReviewItem, Decisions } from "@/lib/review-queue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const item = (id: string): ReviewItem => ({ draftId: id, title: `Title ${id}`, thumbnail: null, price: 20, floor: null, ready: true, reasons: [] });

let root: Root | null = null;
let host: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = null; host?.remove(); });

function render(items: ReviewItem[], decisions: Decisions, extra: Record<string, unknown> = {}) {
  act(() => root!.render(createElement(ReviewQueue, {
    open: true, items, decisions, listing: false,
    onDecide: () => {}, onSavePrice: async () => null, onListAll: () => {}, onClose: () => {}, ...extra,
  })));
}
const text = () => host.textContent ?? "";

describe("ReviewQueue", () => {
  it("stays on the same item when an earlier one finishes mid-review", () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    render([item("b"), item("c")], {});
    expect(text()).toContain("Title b");
    // "a" finishes and lands before "b" in the page's order.
    render([item("a"), item("b"), item("c")], {});
    expect(text()).toContain("Title b");
    expect(text()).toContain("+1 new");
  });

  it("Fix other fields calls onEdit (no new tab) when given", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onEdit = vi.fn();
    render([item("x")], {}, { onEdit });
    expect(host.querySelector('a[target="_blank"]')).toBeNull();
    const btn = [...host.querySelectorAll("button")].find((b) => /Fix other fields/.test(b.textContent ?? ""));
    await act(async () => { btn!.click(); });
    expect(onEdit).toHaveBeenCalledWith("x");
  });

  it("shows the SKU under the title and saves a fix in place", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onSaveSku = vi.fn(async () => null);
    render([{ ...item("x"), sku: "1755" }], {}, { onSaveSku });
    const chip = host.querySelector('[data-testid="review-sku"]') as HTMLButtonElement;
    expect(chip.textContent).toContain("SKU 1755");
    await act(async () => { chip.click(); });
    const input = host.querySelector('[data-testid="review-sku-edit"] input') as HTMLInputElement;
    expect(input.value).toBe("1755");
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "1756");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
    await act(async () => { save.click(); });
    expect(onSaveSku).toHaveBeenCalledWith("x", "1756", undefined);
    expect(host.querySelector('[data-testid="review-sku"]')!.textContent).toContain("SKU 1756");
  });

  it("SKU on a leftover unlisted draft: one tap moves it here", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onSaveSku = vi.fn(async (_id: string, _sku: string, take?: boolean) => (take ? null : { error: 'SKU 1772 is on another draft that isn\'t listed: "Old jacket".', canTake: true }));
    render([{ ...item("x"), sku: null }], {}, { onSaveSku });
    await act(async () => { (host.querySelector('[data-testid="review-sku"]') as HTMLButtonElement).click(); });
    const input = host.querySelector('[data-testid="review-sku-edit"] input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "1772");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click(); });
    const take = host.querySelector('[data-testid="review-sku-take"]') as HTMLButtonElement;
    expect(take.textContent).toContain("Use 1772 here");
    await act(async () => { take.click(); });
    expect(onSaveSku).toHaveBeenLastCalledWith("x", "1772", true);
    expect(host.querySelector('[data-testid="review-sku"]')!.textContent).toContain("SKU 1772");
  });

  it("flags a missing SKU and opens on startAt", () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    render([{ ...item("a"), sku: "A1" }, { ...item("b"), sku: null }], {}, { startAt: "b", onSaveSku: async () => null });
    expect(text()).toContain("Title b");
    expect(host.querySelector('[data-testid="review-sku"]')!.textContent).toContain("No SKU");
  });

  it("offers the next number in the run for a missing SKU", () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    render([{ ...item("a"), sku: "1792" }, { ...item("b"), sku: null }], {}, { startAt: "b", onSaveSku: async () => null });
    expect(host.querySelector('[data-testid="review-sku-suggest"]')!.textContent).toContain("SKU 1793?");
  });

  it("editor link carries the return spot", () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    render([item("x")], {}, { editHref: (id: string) => `/drafts/${id}?from=%2Fbatches` });
    const a = [...host.querySelectorAll("a")].find((x) => /Fix other fields/.test(x.textContent ?? ""));
    expect(a!.getAttribute("href")).toBe("/drafts/x?from=%2Fbatches");
  });

  it("tapping photos only shows them; Make main photo is the only way to change the main one", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onSetCover = vi.fn();
    render([{ ...item("x"), thumbnail: "a.jpg", photos: ["a.jpg", "b.jpg", "c.jpg"] }], {}, { onSetCover });
    const thumbs = host.querySelectorAll('[data-testid="review-thumb"]');
    await act(async () => { (thumbs[2] as HTMLButtonElement).click(); });
    await act(async () => { (thumbs[1] as HTMLButtonElement).click(); });
    expect(onSetCover).not.toHaveBeenCalled();
    const viewer = document.querySelector('[data-testid="photo-viewer"]');
    expect(viewer).not.toBeNull();
    const make = document.querySelector('[data-testid="make-main-photo"]') as HTMLButtonElement;
    await act(async () => { make.click(); });
    expect(onSetCover).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Main photo changed");
  });

  it("Enter in a field never approves; the title is fixed in place", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onDecide = vi.fn();
    const onSaveTitle = vi.fn(async () => null);
    render([item("x")], {}, { onDecide, onSaveTitle });
    await act(async () => { (host.querySelector('[data-testid="review-title"]') as HTMLButtonElement).click(); });
    const box = host.querySelector('[data-testid="review-title-edit"] textarea') as HTMLTextAreaElement;
    expect(box.value).toBe("Title x");
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      set.call(box, "New title x");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onSaveTitle).toHaveBeenCalledWith("x", "New title x");
    expect(onDecide).not.toHaveBeenCalled();
    expect(text()).toContain("New title x");
  });

  const setVal = (el: HTMLInputElement, v: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const box = (label: RegExp) => [...host.querySelectorAll("input")].find((x) => label.test(x.getAttribute("aria-label") ?? "")) as HTMLInputElement;
  const approve = async () => { const b = [...host.querySelectorAll("button")].find((x) => /Approve/.test(x.textContent ?? "")); await act(async () => { b!.click(); }); };

  it("raising the price moves the lowest offer too (Dec 23)", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onSavePrice = vi.fn(async () => null);
    render([{ ...item("x"), price: 30, floor: 23.99, floorPercent: 80 }], {}, { onSavePrice });
    setVal(box(/^Price$/), "50");
    expect(box(/Lowest/).value).toBe("39.99");
    await approve();
    expect(onSavePrice).toHaveBeenCalledWith("x", 50, 39.99, false);
  });

  it("a lowest offer you typed stays put", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onSavePrice = vi.fn(async () => null);
    render([{ ...item("x"), price: 30, floor: 23.99, floorPercent: 80 }], {}, { onSavePrice });
    setVal(box(/Lowest/), "28");
    setVal(box(/^Price$/), "50");
    expect(box(/Lowest/).value).toBe("28");
    await approve();
    expect(onSavePrice).toHaveBeenCalledWith("x", 50, 28, true);
  });

  // Dec 24 (Sel): a typed title was lost unless "Save title" was tapped.
  const typeTitle = async (v: string) => {
    if (!host.querySelector('[data-testid="review-title-edit"]')) await act(async () => { (host.querySelector('[data-testid="review-title"]') as HTMLButtonElement).click(); });
    const el = host.querySelector('[data-testid="review-title-edit"] textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const tap = async (re: RegExp) => { const b = [...host.querySelectorAll("button")].find((x) => re.test(x.getAttribute("aria-label") ?? x.textContent ?? "")); await act(async () => { b!.click(); }); };
  const mount = () => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); };

  it.each([["Approve", /Approve/], ["Skip", /Skip/], ["Close", /Close review/], ["Back", /Previous item/]])("a typed title is saved on %s, before the card is left", async (_n, button) => {
    mount();
    const order: string[] = [];
    const onSaveTitle = vi.fn(async (id: string, t: string) => { order.push(`${id}:${t}`); return null; });
    const left = () => { order.push("left"); };
    render([item("w"), item("x"), item("y")], {}, { startAt: "x", onSaveTitle, onDecide: left, onClose: left });
    await typeTitle("My own title");
    await tap(button);
    expect(order[0]).toBe("x:My own title");
    expect(onSaveTitle).toHaveBeenCalledTimes(1);
  });

  it("saves by itself while typing; the last text wins even when a save is slow", async () => {
    vi.useFakeTimers();
    try {
      mount();
      const done: Array<() => void> = [];
      const onSaveTitle = vi.fn((_id: string, _t: string) => new Promise<string | null>((r) => done.push(() => r(null))));
      render([item("x")], {}, { onSaveTitle });
      await typeTitle("First");
      await act(async () => { vi.advanceTimersByTime(600); });
      expect(onSaveTitle.mock.calls.map((c) => c[1])).toEqual(["First"]);
      await typeTitle("First and last");
      await act(async () => { vi.advanceTimersByTime(600); });
      expect(onSaveTitle).toHaveBeenCalledTimes(1); // never two at once
      await act(async () => { done[0](); });
      expect(onSaveTitle.mock.calls.map((c) => c[1])).toEqual(["First", "First and last"]);
      await act(async () => { done[1](); });
      expect(host.querySelector('[data-testid="title-status"]')!.textContent).toBe("Saved");
    } finally { vi.useRealTimers(); }
  });

  it("a title that can't be saved keeps the card; Undo gives the old one back", async () => {
    mount();
    const onDecide = vi.fn();
    const onSaveTitle = vi.fn(async () => "Couldn't save the title.");
    render([item("x")], {}, { onSaveTitle, onDecide });
    await typeTitle("Offline title");
    await tap(/Approve/);
    expect(onDecide).not.toHaveBeenCalled();
    expect(text()).toContain("Couldn't save the title.");
    await tap(/^Undo$/);
    await tap(/Approve/);
    expect(onDecide).toHaveBeenCalledWith("x", "approve");
  });

  it("an emptied title box keeps the title from before", async () => {
    mount();
    const onSaveTitle = vi.fn(async () => null);
    const onDecide = vi.fn();
    render([item("x")], {}, { onSaveTitle, onDecide });
    await typeTitle("");
    await tap(/Approve/);
    expect(onSaveTitle).not.toHaveBeenCalled();
    expect(onDecide).toHaveBeenCalled();
  });

  it("a typed SKU and price are kept too when the card is left", async () => {
    mount();
    const onSaveSku = vi.fn(async () => null);
    const onSavePrice = vi.fn(async () => null);
    const onDecide = vi.fn();
    render([{ ...item("x"), sku: "1755" }], {}, { onSaveSku, onSavePrice, onDecide });
    await act(async () => { (host.querySelector('[data-testid="review-sku"]') as HTMLButtonElement).click(); });
    setVal(box(/^SKU$/), "1756");
    setVal(box(/^Price$/), "45");
    await tap(/Skip/);
    expect(onSaveSku).toHaveBeenCalledWith("x", "1756", undefined);
    expect(onSavePrice).toHaveBeenCalledWith("x", 45, null, false);
    expect(onDecide).toHaveBeenCalledWith("x", "hold");
  });
});
