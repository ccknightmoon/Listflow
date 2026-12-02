// Refresh listings, browser side: the bulk runner (one at a time, no double
// sends, eBay rate-limit waits, conflicts never forced) and the photo proposal.
import { describe, it, expect, vi } from "vitest";
import { bulkChanges, bulkSummary, proposePhotos, runBulkRefresh, uploadPhotoProposal, type BulkItem, type ApplyAnswer } from "@/lib/listing-refresh-client";
import type { RefreshPlan } from "@/lib/listing-refresh";

const plan = (id: string): RefreshPlan => ({
  draftId: id, listingId: "1", sku: null, imported: false, baseHash: "a".repeat(32),
  changes: [
    { key: "title", label: "Title", short: "title", before: "a", after: "b", defaultOn: true },
    { key: "specifics", label: "Specifics", short: "4 specifics", before: "", after: "", defaultOn: true },
    { key: "price", label: "Price", short: "price", before: "$30", after: "$24.99", defaultOn: false },
  ],
  proposal: { title: "b", specifics: { Size: ["Medium"] }, price: 24.99 }, beforeHtml: "", afterHtml: "", photoUrls: [], notes: [], aiUsed: 1,
});
const item = (id: string, extra: Partial<BulkItem> = {}): BulkItem => ({ id, title: id, sku: null, imported: false, selected: true, status: "ready", plan: plan(id), ticks: ["title", "specifics"], ...extra });

function deps(answers: Record<string, ApplyAnswer[]>) {
  const calls: string[] = [];
  const updates: Array<[string, Partial<BulkItem>]> = [];
  const sleeps: number[] = [];
  return {
    calls, updates, sleeps,
    d: {
      apply: async (it: BulkItem) => { calls.push(it.id); return answers[it.id]?.shift() ?? { success: true }; },
      onUpdate: (id: string, p: Partial<BulkItem>) => updates.push([id, p]),
      sleep: async (ms: number) => { sleeps.push(ms); },
      cancelled: () => false,
    },
  };
}

describe("runBulkRefresh", () => {
  it("sends one at a time with a gap, marks each done, and never sends an item twice", async () => {
    const sent = new Set<string>();
    const t = deps({});
    await runBulkRefresh([item("a"), item("b")], sent, t.d);
    expect(t.calls).toEqual(["a", "b"]);
    expect(t.sleeps).toEqual([1500]);
    await runBulkRefresh([item("a"), item("b")], sent, t.d); // Retry pressed again
    expect(t.calls).toEqual(["a", "b"]);
    expect(t.updates.filter(([, p]) => p.status === "done").map(([id]) => id)).toEqual(["a", "b"]);
  });

  it("waits when eBay says slow down, retries that item once", async () => {
    const t = deps({ a: [{ rateLimited: true, retryAfterMs: 60_000 }, { success: true }] });
    await runBulkRefresh([item("a")], new Set(), t.d);
    expect(t.calls).toEqual(["a", "a"]);
    expect(t.sleeps).toContain(60_000);
    expect(t.updates.at(-1)?.[1].status).toBe("done");
  });

  it("stops the run if eBay keeps limiting (the rest stay for Retry)", async () => {
    const t = deps({ a: [{ rateLimited: true }, { rateLimited: true }] });
    await runBulkRefresh([item("a"), item("b")], new Set(), t.d);
    expect(t.calls).toEqual(["a", "a"]);
    expect(t.updates.at(-1)).toEqual(["a", { status: "error", message: expect.stringMatching(/still limiting/) }]);
  });

  it("a conflict is reported, never forced; errors keep their message; cancel stops", async () => {
    const t = deps({ a: [{ conflict: true }], b: [{ error: "eBay rejected the update: X" }] });
    await runBulkRefresh([item("a"), item("b")], new Set(), t.d);
    expect(t.updates.find(([id, p]) => id === "a" && p.status === "conflict")).toBeTruthy();
    expect(t.updates.find(([id, p]) => id === "b" && p.status === "error")?.[1].message).toMatch(/X/);
    const c = deps({});
    await runBulkRefresh([item("a")], new Set(), { ...c.d, cancelled: () => true });
    expect(c.calls).toEqual([]);
  });

  it("items without a plan are skipped", async () => {
    const t = deps({});
    await runBulkRefresh([item("a", { plan: undefined })], new Set(), t.d);
    expect(t.calls).toEqual([]);
  });
});

describe("bulk item helpers", () => {
  it("sends only ticked changes, with the edited title; price stays out unless ticked", () => {
    expect(bulkChanges(item("a", { title2: "Edited" }))).toEqual({ title: "Edited", specifics: { Size: ["Medium"] } });
    expect(bulkChanges(item("a", { ticks: ["price"] }))).toEqual({ price: 24.99 });
  });
  it("summary of the ticked changes", () => {
    expect(bulkSummary(item("a"))).toBe("Title, 4 specifics");
  });
});

describe("photo proposal", () => {
  it("cleans what it can, moves a clearly better cover first, keeps unreadable photos as they are", async () => {
    const enhance = vi.fn(async (u: string) => {
      if (u === "ebay") throw new Error("tainted");
      return { dataUrl: `fixed:${u}`, changed: u === "b", score: u === "b" ? 0.9 : 0.3 };
    });
    const p = await proposePhotos(["a", "b", "ebay"], enhance);
    expect(p?.coverMoved).toBe(true);
    expect(p?.items.map((i) => i.after)).toEqual(["fixed:b", "a", "ebay"]);
    const up = await uploadPhotoProposal(p!, async (d) => `/api/photos/u1/${d.replace(/\W/g, "")}.jpg`);
    expect(up.urls).toEqual(["/api/photos/u1/fixedb.jpg", "a", "ebay"]);
    expect(up.originals).toEqual({ "/api/photos/u1/fixedb.jpg": "b" });
  });
  it("nothing to change → null (no Photos row)", async () => {
    expect(await proposePhotos(["a", "b"], async (u) => ({ dataUrl: u, changed: false, score: 0.5 }))).toBeNull();
  });
});
