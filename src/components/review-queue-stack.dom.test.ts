// @vitest-environment happy-dom
// Dec 18, 2026 (Sel): going to the next card and back showed two items'
// main photos stacked on one card. One card = one main picture, always.
import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
import ReviewQueue from "./ReviewQueue";
import type { ReviewItem, Decisions } from "@/lib/review-queue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const item = (id: string, withPhoto = true): ReviewItem => ({ draftId: id, title: `Title ${id}`, thumbnail: withPhoto ? `https://x/${id}.jpg` : null, price: 20, floor: null, ready: true, reasons: [] });

let root: Root | null = null;
let host: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = null; host?.remove(); });

describe("ReviewQueue main photo", () => {
  it("never shows two items' photos on one card when going next and back", async () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    let decisions: Decisions = {};
    const items = [item("a"), item("b", false), item("c"), { ...item("d"), photos: ["https://x/d.jpg", "https://x/d2.jpg"] }];
    const draw = () => act(() => root!.render(createElement(ReviewQueue, {
      open: true, items, decisions, listing: false,
      onDecide: (id: string, d: "approve" | "hold" | null) => { decisions = { ...decisions }; if (d) decisions[id] = d; else delete decisions[id]; },
      onSavePrice: async () => null, onListAll: () => {}, onClose: () => {},
    })));
    draw();
    const mains = () => [...host.querySelectorAll('[data-testid="review-main-photo"]')];
    const click = async (label: RegExp) => {
      const b = [...host.querySelectorAll("button")].find((x) => label.test(x.getAttribute("aria-label") ?? x.textContent ?? ""))!;
      await act(async () => { b.click(); });
      draw();
    };
    // a -> b (no photo) -> c, back to b, back to a, forward again.
    const steps: RegExp[] = [/Approve/, /Approve/, /Previous item/, /Previous item/, /Skip/, /Approve/, /Approve/, /Previous item/, /Previous item/];
    for (const s of steps) {
      await click(s);
      const title = host.querySelector("[data-testid=review-scroll] [data-testid=review-title]")?.textContent ?? "";
      const id = title.replace("Title ", "");
      const pic = mains()[0] as HTMLImageElement | undefined;
      if (pic?.tagName === "IMG") expect(pic.getAttribute("src")).toBe(`https://x/${id}.jpg`);
      expect(mains().length, `after ${s}: ${host.querySelector("[data-testid=review-scroll] [data-testid=review-title]")?.textContent}`).toBe(title.startsWith("Title ") ? 1 : 0);
    }
  });
});
