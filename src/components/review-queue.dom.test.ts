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

  it("a doubt is a question with buttons: one tap answers it, a refused one says why (Dec 31)", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    const onAnswer = vi.fn(async (_id: string, key: string): Promise<string | null> => (key === "size" ? "No signal. Try again." : null));
    const quick = {
      questions: [
        { key: "price" as const, text: "Which price?", choices: [{ label: "$149.99 like eBay", value: "149.99" }, { label: "$34.99 as usual", value: "34.99" }] },
        { key: "size" as const, text: "Which size?", choices: [{ label: "L", value: "L" }, { label: "XL", value: "XL" }] },
      ],
      rest: ["The title doesn't show the brand"],
    };
    render([{ ...item("x"), price: 149.99, floor: 120, ready: false, reasons: ["old words"], quick }], {}, { onAnswer });
    expect(text()).toContain("The title doesn't show the brand");
    expect(text()).not.toContain("old words");
    const tap = (label: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent!.trim() === label)!.click(); });
    await tap("$34.99 as usual");
    // The lowest offer moves with the price.
    expect(onAnswer).toHaveBeenCalledWith("x", "price", "34.99", 26.99);
    // The page hands the item back without the answered question.
    render([{ ...item("x"), price: 34.99, floor: 26.99, ready: false, reasons: [], quick: { ...quick, questions: [quick.questions[1]] } }], {}, { onAnswer });
    expect(host.querySelector("[data-testid=quick-price]")).toBeNull();
    expect([...host.querySelectorAll("input")].some((i) => i.value === "34.99")).toBe(true);
    await tap("XL");
    expect(host.querySelector("[data-testid=quick-size]")!.textContent).toContain("No signal. Try again.");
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

  it("a typed brand is saved on Approve without tapping Save; a refused one keeps the card", async () => {
    mount();
    const onSaveFacts = vi.fn<(id: string, p: Record<string, string>) => Promise<string | null>>(async () => null);
    const onDecide = vi.fn();
    onSaveFacts.mockResolvedValueOnce("No connection.");
    render([proofItem()], {}, { onSaveFacts, onDecide });
    await act(async () => { $('[aria-label="Change brand"]').click(); });
    const input = $('[data-testid="review-fact-edit"] input') as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Gildan"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    const approve = () => act(async () => { [...host.querySelectorAll("button")].find((b) => /Approve/.test(b.textContent ?? ""))!.click(); });
    await approve();
    expect(onDecide).not.toHaveBeenCalled();
    expect(text()).toContain("No connection.");
    await approve();
    expect(onSaveFacts).toHaveBeenLastCalledWith("x", { brand: "Gildan" });
    expect(onDecide).toHaveBeenCalledWith("x", "approve");
  });

  it("an open title box follows a brand fix that rewrote the title", async () => {
    mount();
    const onSaveTitle = vi.fn(async () => null);
    render([proofItem()], {}, { onSaveTitle });
    await act(async () => { $('[data-testid="review-title"]').click(); });
    render([{ ...proofItem(), title: "Gildan tee" }], {}, { onSaveTitle });
    expect(($('[data-testid="review-title-edit"] textarea') as HTMLTextAreaElement).value).toBe("Gildan tee");
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Done")!.click(); });
    expect($('[data-testid="review-title"]').textContent).toContain("Gildan tee");
    expect(onSaveTitle).not.toHaveBeenCalled();
  });

  it("+$5 moves the price and the floor with it; saved on Approve", async () => {
    mount();
    const onSavePrice = vi.fn(async () => null);
    render([proofItem()], {}, { onSavePrice });
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "+$5")!.click(); });
    await act(async () => { [...host.querySelectorAll("button")].find((b) => /Approve/.test(b.textContent ?? ""))!.click(); });
    expect(onSavePrice).toHaveBeenCalledWith("x", 25, 19.99, false);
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

  it("era: one tap on the chip, then prices of the same age; nothing changes until Use is tapped", async () => {
    vi.useFakeTimers();
    try {
      host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
      const onSaveFacts = vi.fn(async () => null);
      const eraPrice = vi.fn(async () => ({ low: 40, typical: 75, high: 120, used: 9 }));
      const base = { ...item("x"), title: "Pearl Jam Tee XL", eraHint: { era: "90s" as const, why: "single stitch" } };
      render([base], {}, { onSaveFacts, eraPrice });
      const hint = host.querySelector('[data-testid="review-era-hint"]') as HTMLButtonElement;
      expect(hint.textContent).toContain("Vintage 90s? Tap to add. single stitch");
      await act(async () => { hint.click(); });
      expect(onSaveFacts).toHaveBeenCalledWith("x", { era: "90s" });
      render([{ ...base, title: "Vintage 90s Pearl Jam Tee XL" }], {}, { onSaveFacts, eraPrice });
      expect(host.querySelector('[data-testid="review-era-hint"]')).toBeNull();
      expect((host.querySelector('[data-testid="review-era"]') as HTMLSelectElement).value).toBe("90s");
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      expect(eraPrice).toHaveBeenCalledTimes(1);
      const line = host.querySelector('[data-testid="era-price"]')!;
      expect(line.textContent).toContain("ask $40.00 to $120.00 (9 on eBay)");
      const price = host.querySelector('input[id^="review-x"]') as HTMLInputElement;
      expect(price.value).toBe("20");
      await act(async () => { (line.querySelector("button") as HTMLButtonElement).click(); });
      expect(price.value).toBe("75");
    } finally { vi.useRealTimers(); }
  });

  it("an item that already had its era asks for no prices", async () => {
    vi.useFakeTimers();
    try {
      host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
      const eraPrice = vi.fn(async () => null);
      render([{ ...item("x"), title: "Vintage 90s Pearl Jam Tee XL" }], {}, { onSaveFacts: vi.fn(), eraPrice });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(eraPrice).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("the next card opens at its top, not where the last one was scrolled to", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    render([item("a"), item("b")], {});
    const box = host.querySelector('[data-testid="review-scroll"]') as HTMLDivElement;
    box.scrollTop = 300;
    expect(box.scrollTop).toBe(300);
    await act(async () => { [...host.querySelectorAll("button")].find((b) => /Approve/.test(b.textContent ?? ""))!.click(); });
    expect(text()).toContain("Title b");
    expect(box.scrollTop).toBe(0);
  });

  const mountNew = () => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); };
  const button = (re: RegExp) => [...host.querySelectorAll("button")].find((b) => re.test(b.textContent ?? ""));
  const noSku = { headline: "This didn't list", steps: [{ kind: "sku" as const, text: "It has no SKU." }], note: null };

  it("an approved item that didn't list: opens on it with the fix, never an empty page (Sel, Dec 30)", async () => {
    mountNew();
    const onSaveSku = vi.fn(async () => null);
    const onListOne = vi.fn();
    const onDecide = vi.fn();
    const failed = { ...item("tee"), sku: null, skuSuggest: "1905", problem: noSku };
    render([failed], { tee: "approve" }, { onSaveSku, onListOne, onDecide });
    expect(text()).not.toContain("All reviewed");
    expect(host.querySelector('[data-testid="problem-box"]')!.textContent).toContain("It has no SKU.");
    await act(async () => { button(/SKU 1905\? Tap to use it/)!.click(); });
    expect(onSaveSku).toHaveBeenCalledWith("tee", "1905", undefined);
    await act(async () => { button(/List it now/)!.click(); });
    expect(onDecide).toHaveBeenCalledWith("tee", "approve");
    expect(onListOne).toHaveBeenCalledWith("tee");
    render([{ ...failed, busy: "Listing it now…" }], { tee: "approve" }, { onSaveSku, onListOne, onDecide });
    expect(text()).toContain("Listing it now…");
    render([{ ...failed, problem: { ...noSku, steps: [{ kind: "details", text: "eBay said no." }] } }], { tee: "approve" }, { onSaveSku, onListOne, onDecide });
    expect(text()).toContain("eBay said no.");
  });

  it("fails while the end page is showing: the card comes up by itself; Skip leaves it", async () => {
    mountNew();
    render([item("a")], { a: "approve" });
    expect(text()).toContain("All reviewed");
    render([{ ...item("a"), problem: noSku }], { a: "approve" });
    expect(text()).toContain("Title a");
    render([{ ...item("a"), problem: noSku }], { a: "hold" });
    expect(host.querySelector('[data-testid="problem-box"]')).not.toBeNull();
  });

  it("a missing eBay field is picked right in the box", async () => {
    mountNew();
    const onFixField = vi.fn(async () => null);
    render([{ ...item("a"), problem: { headline: "This didn't list", note: null, steps: [{ kind: "field", aspect: "Department", options: ["Men", "Women"], strict: true, text: "eBay needs Department." }] } }], {}, { onFixField, onListOne: () => {} });
    const sel = host.querySelector('select[aria-label="Department"]') as HTMLSelectElement;
    await act(async () => { sel.value = "Men"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(onFixField).toHaveBeenCalledWith("a", "Department", "Men");
  });
});
