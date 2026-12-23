// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allItemsDone, phoneCopyIsOver } from "./finished-batches";
import { closeSession, fetchLatestSession } from "./batch-session-client";
import { parkedLeft, readParkedBatch, rememberParkedBatch } from "./parked-batch";

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());
const S = "11111111-1111-4111-8111-111111111111";

describe("is the batch finished", () => {
  it("only when every item has a draft that needs nothing more", () => {
    expect(allItemsDone([[0], [1]], { 0: "a", 1: "b" }, new Set())).toBe(true);
    expect(allItemsDone([[0], [1]], { 0: "a", 1: "b" }, new Set(["b"]))).toBe(false);
    expect(allItemsDone([[0], [1]], { 0: "a" }, new Set())).toBe(false);
    expect(allItemsDone([], {}, new Set())).toBe(false);
  });
  it("the phone's leftover copy goes, but work done on it since is kept", () => {
    expect(phoneCopyIsOver({ state: "closed", at: 100_000 }, 90_000)).toBe(true);
    expect(phoneCopyIsOver({ state: "done", at: 100_000 }, 200_000)).toBe(false);
    expect(phoneCopyIsOver({ state: "open", at: 100_000 }, 90_000)).toBe(false);
    expect(phoneCopyIsOver({ state: "unknown", at: null }, 90_000)).toBe(false);
  });
});

it("a close that didn't arrive (weak signal) is sent again, and the batch isn't offered meanwhile", async () => {
  let up = false;
  const closed: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") { if (!up) throw new Error("offline"); closed.push(url); return Response.json({ ok: true }); }
    return Response.json({ session: { id: S, state: { photos: [{}] } } });
  }));
  closeSession(S);
  expect((await fetchLatestSession({ sessionId: S })).session).toBeNull();
  expect((await fetchLatestSession({ sessionId: S })).phoneOver).toBe(true);
  up = true;
  await fetchLatestSession();
  expect(closed).toEqual([`/api/batch-session/${S}`]);
  expect(localStorage.getItem("listflow:closing-batches")).toBeNull();
});

it("Home's 'Earlier batch' counts what is still to list, and goes away once all are listed", async () => {
  rememberParkedBatch(2, Date.now(), ["a", "b"]);
  let listed = ["a"];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: ["a", "b"].map((id) => ({ id, exists: true, ebayListingId: listed.includes(id) ? "1" : null })) })));
  expect(await parkedLeft()).toBe(1);
  listed = ["a", "b"];
  expect(await parkedLeft()).toBe(0);
  expect(readParkedBatch()).toBe(0);
});
