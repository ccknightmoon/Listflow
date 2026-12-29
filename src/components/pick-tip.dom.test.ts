// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PhotoPickerInput from "./PhotoPickerInput";
import PickTipSheet from "./PickTipSheet";
import { pickTip, pickTipAgain, pickTipDue, SLOW_PICK_MS, wasSlowConversion } from "@/lib/pick-tip";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Safari/604.1";
let root: Root, opened: number;
const ua = (v: string) => Object.defineProperty(navigator, "userAgent", { value: v, configurable: true });
const show = (tip?: boolean) => act(async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(createElement("div", null, createElement(PhotoPickerInput, { onFiles: vi.fn(), onOpen: () => { opened++; }, tip }), createElement(PickTipSheet)));
});
const input = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
const tap = (el: HTMLElement) => act(async () => { el.click(); });
const go = () => document.querySelector<HTMLButtonElement>('[data-testid="pick-tip-go"]');

beforeEach(() => { localStorage.clear(); pickTipAgain(); opened = 0; });
afterEach(async () => { await act(async () => { pickTip.close(); root.unmount(); }); document.body.innerHTML = ""; });

describe("tip before the iPhone's photo screen", () => {
  it("comes first once, its button opens the photo screen, then never in the way again", async () => {
    ua(IPHONE);
    await show();
    await tap(input());
    expect(opened).toBe(0);
    expect(document.body.textContent).toContain("tap the check once");
    await tap(go()!);
    expect(opened).toBe(1);
    expect(go()).toBeNull();
    await tap(input());
    expect(opened).toBe(2);
  });
  it("closing it without picking shows it next time", async () => {
    ua(IPHONE);
    await show();
    await tap(input());
    await act(async () => { pickTip.close(); });
    expect(pickTipDue()).toBe(true);
    expect(opened).toBe(0);
  });
  it("not on a computer, and not for adding a photo or two to an item", async () => {
    ua("Mozilla/5.0 (Macintosh)");
    await show();
    await tap(input());
    expect(opened).toBe(1);
    await act(async () => root.unmount());
    ua(IPHONE);
    await show(false);
    await tap(input());
    expect(opened).toBe(2);
  });
  it("comes back after a slow pick the phone converted, not after originals or a quick one", () => {
    const files = (type: string) => Array.from({ length: 30 }, () => ({ type }));
    expect(wasSlowConversion(files("image/jpeg"), SLOW_PICK_MS)).toBe(true);
    expect(wasSlowConversion(files("image/heic"), SLOW_PICK_MS)).toBe(false);
    expect(wasSlowConversion(files("image/jpeg"), 9000)).toBe(false);
  });
});
