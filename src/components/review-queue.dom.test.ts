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

  // Dec 23: proof beside what was read, and tap to fix.
  const proofItem = (): ReviewItem => ({ ...item("x"), brand: "Gilda", size: "L", condition: "Excellent used", sku: "1755", floorPercent: 80, floor: 16, flaws: "small stain on cuff", measurements: "Measurements: Pit to pit: 22 in.", tagPhoto: { src: "tag.jpg" }, skuPhoto: { src: "sku.jpg" }, sizeOptions: ["M", "L", "XL"] });
  const mount = () => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); };
  const $ = (sel: string) => host.querySelector(sel) as HTMLElement;

  it("shows the tag and SKU photos, flaws and measurements; opening one changes nothing", async () => {
    mount();
    const onSaveFacts = vi.fn(async () => null), onSetCover = vi.fn();
    render([proofItem()], {}, { onSaveFacts, onSetCover });
    expect($('[data-testid="proof-tag"] img').getAttribute("src")).toBe("tag.jpg");
    expect($('[data-testid="proof-sku"] img').getAttribute("src")).toBe("sku.jpg");
    expect($('[data-testid="review-details"]').textContent).toContain("small stain on cuff");
    await act(async () => { $('[data-testid="proof-sku"]').click(); });
    expect(document.body.innerHTML).not.toContain("Make main photo");
    expect(onSaveFacts).not.toHaveBeenCalled();
    expect(onSetCover).not.toHaveBeenCalled();
  });

  it("no copy of the tag photo loads: it goes away, the chips stay", async () => {
    mount();
    render([proofItem()], {}, { onSaveFacts: async () => null });
    await act(async () => { $('[data-testid="proof-tag"] img').dispatchEvent(new Event("error")); });
    expect($('[data-testid="proof-tag"]')).toBeNull();
    expect($('[data-testid="review-chips"]').textContent).toContain("Gilda");
  });

  it("tap to fix: size and condition save on pick, brand on Save; an error stays on the card", async () => {
    mount();
    const onSaveFacts = vi.fn<(id: string, p: Record<string, string>) => Promise<string | null>>(async () => null);
    render([proofItem()], {}, { onSaveFacts });
    const choose = async (label: string, v: string) => act(async () => {
      const el = $(`select[aria-label="${label}"]`) as HTMLSelectElement;
      el.value = v; el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await choose("Size", "XL");
    await choose("Condition", "Fair - notable flaws");
    expect(onSaveFacts.mock.calls).toEqual([["x", { size: "XL" }], ["x", { condition: "Fair - notable flaws" }]]);
    onSaveFacts.mockResolvedValueOnce("No connection.");
    await act(async () => { $('[aria-label="Change brand"]').click(); });
    const input = $('[data-testid="review-fact-edit"] input') as HTMLInputElement;
    expect(input.value).toBe("Gilda");
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Gildan"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    const saveBtn = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
    await act(async () => { saveBtn().click(); });
    expect(text()).toContain("No connection.");
    await act(async () => { saveBtn().click(); });
    expect(onSaveFacts).toHaveBeenLastCalledWith("x", { brand: "Gildan" });
    expect($('[data-testid="review-fact-edit"]')).toBeNull();
  });

  it("+$5 moves the price and the floor with it; saved on Approve", async () => {
    mount();
    const onSavePrice = vi.fn(async () => null);
    render([proofItem()], {}, { onSavePrice });
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "+$5")!.click(); });
    await act(async () => { [...host.querySelectorAll("button")].find((b) => /Approve/.test(b.textContent ?? ""))!.click(); });
    expect(onSavePrice).toHaveBeenCalledWith("x", 25, 19.99, false);
  });
});
