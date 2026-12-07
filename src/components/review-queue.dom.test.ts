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
});
