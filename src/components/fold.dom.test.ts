// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import Fold from "./Fold";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Fold: one setting that opens on tap", () => {
  let host: HTMLDivElement, root: Root;
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    window.history.replaceState({}, "", "/settings");
  });
  const show = (linkId?: string) => act(() => root.render(createElement(Fold, { title: "Quiet hours", summary: "Off", linkId, action: createElement("i", { id: "sw" }) } as never, createElement("input", { id: "in" }))));
  const head = () => host.querySelector("button")!;

  it("starts closed with its switch showing, and builds what's inside only when opened", () => {
    show();
    expect(host.textContent).toContain("Quiet hours");
    expect(host.querySelector("#sw")).toBeTruthy();
    expect(host.querySelector("#in")).toBeNull();
    act(() => head().click());
    expect(head().getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("#in")).toBeTruthy();
  });

  it("folding keeps a half-typed value", () => {
    show();
    act(() => head().click());
    (host.querySelector("#in") as HTMLInputElement).value = "12";
    act(() => head().click());
    expect((host.querySelector("#in")!.parentElement as HTMLElement).hidden).toBe(true);
    act(() => head().click());
    expect((host.querySelector("#in") as HTMLInputElement).value).toBe("12");
  });

  it("a link opens it", () => {
    window.history.replaceState({}, "", "/settings?s=photos&open=photo-storage");
    show("photo-storage");
    expect(head().getAttribute("aria-expanded")).toBe("true");
  });
});
