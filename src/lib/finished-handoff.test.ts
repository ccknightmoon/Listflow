import { afterEach, describe, expect, it, vi } from "vitest";
import { handoffAllListed, withServerDrafts } from "./finished-handoff";
import type { SessionSnapshot } from "./batch-session";

const snap = (over: Partial<SessionSnapshot> = {}) => ({
  step: "results", photos: [{}, {}], groups: [[0], [1]], results: [{ pending: true }, { pending: true }],
  draftIds: {}, listedUrls: {}, handedOff: [0, 1], serverBatchId: "b1", savedAt: 1, ...over,
}) as unknown as SessionSnapshot;
const job = (i: number, over = {}) => ({ kind: "analyze", item_key: String(i).padStart(4, "0"), status: "done", draft_id: `d${i}`, ...over });

function server(jobs: unknown[], listed: Record<string, string | null>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/jobs")) return Response.json({ jobs });
    const ids = decodeURIComponent(url.split("ids=")[1]).split(",");
    return Response.json({ items: ids.map((id) => ({ id, exists: id in listed, ebayListingId: listed[id] ?? null })) });
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe("a batch the server finished", () => {
  it("is done once every item is on eBay", async () => {
    server([job(0), job(1)], { d0: "111", d1: "222" });
    expect(await handoffAllListed(snap())).toBe(true);
  });
  it("is still offered while one item isn't listed", async () => {
    server([job(0), job(1)], { d0: "111", d1: null });
    expect(await handoffAllListed(snap())).toBe(false);
  });
  it("is still offered while the server is working on an item", async () => {
    server([job(0), job(1, { status: "running", draft_id: null })], { d0: "111" });
    expect(await handoffAllListed(snap())).toBe(false);
  });
  it("is still offered when an item the server never had isn't listed", async () => {
    server([job(0)], { d0: "111" });
    expect(await handoffAllListed(snap({ handedOff: [0] }))).toBe(false);
  });
  it("is kept when the check fails (offline)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await handoffAllListed(snap())).toBe(false);
  });
  it("never replaces a draft id the phone already has", () => {
    expect(withServerDrafts(snap({ draftIds: { 0: "mine" } }), [job(0), job(1)])).toEqual({ 0: "mine", 1: "d1" });
  });
});
