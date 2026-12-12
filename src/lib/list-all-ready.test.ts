import { describe, it, expect, vi } from "vitest";
import { initialRows, runListAllReady, summarizeRows, type ReadyDraft } from "./list-all-ready";

const d = (id: string, over: Partial<ReadyDraft> = {}): ReadyDraft => ({ id, title: `Item ${id}`, thumbnail_url: null, ...over });

describe("List all ready", () => {
  it("skips listed, scheduled, already-queued and duplicate drafts", () => {
    const rows = initialRows([d("a"), d("a"), d("b", { ebay_listing_id: "1" }), d("c", { ebay_scheduled_for: "2026-12-02" }), d("q")], (id) => id === "q");
    expect(rows.map((r) => [r.id, r.status])).toEqual([["a", "waiting"], ["b", "skipped"], ["c", "skipped"], ["q", "skipped"]]);
  });
  it("only drafts eBay accepts are queued; the rest show eBay's reason", async () => {
    const enqueue = vi.fn();
    const rows = await runListAllReady(initialRows([d("ok1"), d("bad"), d("ok2")], () => false), {
      check: async (id) => (id === "bad" ? { error: '"9" is not a valid value for Size.' } : { success: true }),
      enqueue,
      inQueue: () => false,
      onUpdate: () => {},
    });
    expect(enqueue.mock.calls.map((c) => c[0].draftId).sort()).toEqual(["ok1", "ok2"]);
    expect(rows.find((r) => r.id === "bad")).toMatchObject({ status: "rejected", message: '"9" is not a valid value for Size.' });
    expect(summarizeRows(rows)).toMatchObject({ queued: 2, rejected: 1 });
  });
  it("never double-posts: a draft that got queued elsewhere meanwhile is skipped, each draft checked once", async () => {
    const queued = new Set<string>();
    const check = vi.fn(async () => ({ success: true }));
    const deps = { check, enqueue: (x: { draftId: string }) => queued.add(x.draftId), inQueue: (id: string) => queued.has(id), onUpdate: () => {} };
    const rows = initialRows([d("a"), d("b")], () => false);
    await runListAllReady(rows, deps);
    expect(check).toHaveBeenCalledTimes(2);
    // a second run (double tap) finds both already queued
    const again = await runListAllReady(initialRows([d("a"), d("b")], deps.inQueue), deps);
    expect(check).toHaveBeenCalledTimes(2);
    expect(again.every((r) => r.status === "skipped")).toBe(true);
  });
  it("stops asking eBay when the connection needs fixing", async () => {
    const check = vi.fn(async () => ({ reconnect: true }));
    const rows = await runListAllReady(initialRows([d("a"), d("b"), d("c")], () => false), { check, enqueue: vi.fn(), inQueue: () => false, onUpdate: () => {}, concurrency: 1 });
    expect(check).toHaveBeenCalledTimes(1);
    expect(rows.filter((r) => r.status === "waiting")).toHaveLength(2);
  });
  it("network errors are per item (retry later)", async () => {
    const rows = await runListAllReady(initialRows([d("a")], () => false), { check: async () => { throw new Error("Load failed"); }, enqueue: vi.fn(), inQueue: () => false, onUpdate: () => {} });
    expect(rows[0]).toMatchObject({ status: "rejected", message: "Load failed" });
  });
  it("hands drafts to the queue lowest SKU first, even when eBay answers out of order", async () => {
    const order: string[] = [];
    const delay: Record<string, number> = { a: 30, b: 1, c: 10 };
    await runListAllReady(initialRows([d("c", { custom_sku: "1757" }), d("a", { custom_sku: "1755" }), d("b", { custom_sku: "1756" })], () => false), {
      check: async (id) => { await new Promise((r) => setTimeout(r, delay[id])); return { success: true }; },
      enqueue: (x) => order.push(x.draftId),
      inQueue: () => false,
      onUpdate: () => {},
      concurrency: 3,
    });
    expect(order).toEqual(["a", "b", "c"]);
  });
});
