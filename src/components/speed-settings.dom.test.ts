// @vitest-environment happy-dom
// Settings -> Listing speed, clicked in a real DOM (Dec 4 hardening): each
// switch sends only its own field, auto-list asks first, a failed save puts
// the switch back.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";

const confirm = vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  return { answer: true };
});
vi.mock("@/lib/confirm", () => ({ confirmAction: vi.fn(async () => confirm.answer), registerConfirmHost: vi.fn() }));
vi.mock("@/components/BulkFloorCard", () => ({ default: () => null }));

import SpeedSettingsCard from "./SpeedSettings";

let root: Root;
let host: HTMLDivElement;
let patches: unknown[] = [];
let fail = false;

beforeEach(() => {
  patches = [];
  fail = false;
  const fake = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      const p = JSON.parse(String(init.body));
      patches.push(p);
      if (fail) return new Response(JSON.stringify({ error: "Couldn't save." }), { status: 500, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ ok: true, settings: { ...p } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ settings: null }), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fake);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const sw = (title: RegExp) => {
  const rows = [...host.querySelectorAll('[role="switch"]')];
  return rows.find((b) => title.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement | undefined;
};
async function flush() { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); }

describe("Settings -> Listing speed (DOM)", () => {
  it("defaults: auto-list OFF, pause OFF, auto-start ON", async () => {
    act(() => root.render(createElement(SpeedSettingsCard)));
    await flush();
    expect(sw(/Auto-list Ready items/)?.getAttribute("aria-checked")).toBe("false");
    expect(sw(/Pause all automations/)?.getAttribute("aria-checked")).toBe("false");
    expect(sw(/Start analysing by itself/)?.getAttribute("aria-checked")).toBe("true");
  });

  it("auto-list asks first; 'no' sends nothing, 'yes' sends only autoListReady", async () => {
    act(() => root.render(createElement(SpeedSettingsCard)));
    await flush();
    confirm.answer = false;
    await act(async () => sw(/Auto-list Ready items/)!.click());
    await flush();
    expect(patches).toEqual([]);
    confirm.answer = true;
    await act(async () => sw(/Auto-list Ready items/)!.click());
    await flush();
    expect(patches).toEqual([{ autoListReady: true }]);
  });

  it("pause all sends only automationsPaused; a failed save flips the switch back", async () => {
    act(() => root.render(createElement(SpeedSettingsCard)));
    await flush();
    fail = true;
    await act(async () => sw(/Pause all automations/)!.click());
    await flush();
    expect(patches).toEqual([{ automationsPaused: true }]);
    expect(sw(/Pause all automations/)?.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toMatch(/Couldn't save/);
  });
});
