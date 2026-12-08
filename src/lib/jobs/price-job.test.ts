import { describe, it, expect, vi } from "vitest";
import { processPrice, priceProblem, priceJobInput, type PriceJobDeps } from "./price-job";
import { progressLine, summarizeBatches, isBatchActive } from "./summary";
import { createPublishQueue } from "@/lib/publish-queue";
import { trayRowFromJob } from "@/lib/price-runs";
import type { Job } from "./types";

const job = (input: Record<string, unknown>): Job => ({
  id: "j1", user_id: "u1", batch_id: "b1", item_key: String(input.listingId ?? "x"), kind: "price", status: "running",
  attempts: 1, max_attempts: 4, run_after: "", locked_until: null, lease_token: "t", input, result: null, draft_id: null, error: null,
  created_at: "", updated_at: "", finished_at: null,
});
const conn = { userId: "u1" } as never;
const deps = (over: Partial<PriceJobDeps> = {}): PriceJobDeps => ({
  ebayConnection: async () => conn,
  draftPriceInfo: async () => ({ costBasis: 5, offerFloor: 20, sku: "SKU1" }),
  revisePrice: vi.fn(async () => ({ ok: true })),
  savePrice: vi.fn(async () => null),
  ...over,
});
const base = { listingId: "123456789012", to: 26.99, from: 29.99, draftId: "d1", minPrice: 24, keepAboveOfferFloor: true, title: "Tee", thumbnail: null };

describe("price jobs on the server queue (Dec 2026)", () => {
  it("changes the price, passes the SKU, and keeps the draft in step", async () => {
    const d = deps();
    const out = await processPrice(job(base), d);
    expect(out).toMatchObject({ type: "done", result: { from: 29.99, to: 26.99, title: "Tee" } });
    expect(d.revisePrice).toHaveBeenCalledWith(conn, "123456789012", 26.99, "SKU1");
    expect(d.savePrice).toHaveBeenCalledWith("u1", "d1", 26.99, undefined);
  });

  it("a drop below the floor moves the floor down (same % of price) so the next Update works", async () => {
    const reviseFloor = vi.fn(async () => true);
    const d = deps({ draftPriceInfo: async () => ({ costBasis: null, offerFloor: 24, sku: null }), reviseFloor });
    await processPrice(job({ ...base, to: 20, minPrice: null, keepAboveOfferFloor: false }), d);
    // 24 of 29.99 = 80% -> 80% of 20 = 16 -> 15.99
    expect(d.savePrice).toHaveBeenCalledWith("u1", "d1", 20, 15.99);
    // Floor first, so eBay never sees a price under the old floor.
    expect(reviseFloor.mock.invocationCallOrder[0]).toBeLessThan((d.revisePrice as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]);
  });

  it("re-checks the minimum, cost and Best Offer floor before eBay", async () => {
    const d = deps({ draftPriceInfo: async () => ({ costBasis: 5, offerFloor: 26.99, sku: null }) });
    const out = await processPrice(job(base), d);
    expect(out).toMatchObject({ type: "dead", error: expect.stringMatching(/Best Offer floor/) });
    expect(d.revisePrice).not.toHaveBeenCalled();
    expect(priceProblem({ to: 23, minPrice: 24, keepAboveOfferFloor: false }, null)).toMatch(/minimum/);
    expect(priceProblem({ to: 4, minPrice: null, keepAboveOfferFloor: false }, { costBasis: 6, offerFloor: null, sku: null })).toMatch(/what you paid/);
    expect(priceProblem({ to: 0.5, minPrice: null, keepAboveOfferFloor: false }, null)).toMatch(/0\.99/);
  });

  it("listing problems go to 'needs a look'; eBay limits and network errors retry", async () => {
    const dead = await processPrice(job(base), deps({ revisePrice: async () => ({ ok: false, error: '"Regular" is not a valid Size Type' }) }));
    expect(dead.type).toBe("dead");
    const rate = await processPrice(job(base), deps({ revisePrice: async () => ({ ok: false, error: "Call usage limit has been reached" }) }));
    expect(rate).toMatchObject({ type: "retry", rateLimited: true });
    const net = await processPrice(job(base), deps({ revisePrice: async () => { throw new Error("fetch failed"); } }));
    expect(net.type).toBe("retry");
  });

  it("no eBay connection or a bad job: needs a look, nothing sent", async () => {
    expect((await processPrice(job(base), deps({ ebayConnection: async () => null }))).type).toBe("dead");
    expect(priceJobInput({ listingId: "abc", to: 5 })).toBeNull();
    expect((await processPrice(job({ listingId: "abc", to: 5 }), deps())).type).toBe("dead");
  });

  it("tray line for a price-only run", () => {
    const rows = [
      { batch_id: "b", kind: "price" as const, status: "done" as const, created_at: "1" },
      { batch_id: "b", kind: "price" as const, status: "running" as const, created_at: "1" },
      { batch_id: "b", kind: "price" as const, status: "dead" as const, created_at: "1" },
    ];
    const [b] = summarizeBatches(rows);
    expect(isBatchActive(b)).toBe(true);
    expect(progressLine(b)).toBe("Changing prices 2/3…");
    const [done] = summarizeBatches(rows.map((r) => ({ ...r, status: r.status === "running" ? ("done" as const) : r.status })));
    expect(isBatchActive(done)).toBe(false);
    expect(progressLine(done)).toBe("2 prices changed · 1 needs a look");
  });
});

describe("tray rows for server price runs", () => {
  it("shows server progress without running anything in the app; Retry asks the server", () => {
    const publish = vi.fn(async () => ({ success: true }));
    const q = createPublishQueue(publish);
    const retry = vi.fn();
    q.setExternal([{ id: "price:1", title: "Tee", kind: "price", note: "$29.99 → $26.99", status: "queued", retry }]);
    expect(q.getItems()[0]).toMatchObject({ status: "queued" });
    expect(publish).not.toHaveBeenCalled();
    q.setExternal([{ id: "price:1", title: "Tee", kind: "price", status: "failed", error: "bad size", retry }]);
    expect(q.getItems()).toHaveLength(1);
    expect(q.getItems()[0]).toMatchObject({ status: "failed", error: "bad size" });
    q.retry("price:1");
    expect(retry).toHaveBeenCalledTimes(1);
    expect(q.getItems()[0].status).toBe("queued");
    expect(publish).not.toHaveBeenCalled();
  });

  it("maps job states to tray rows", () => {
    expect(trayRowFromJob({ status: "done", error: null, item_key: "1", result: { title: "Tee", from: 29.99, to: 26.99 } })).toMatchObject({ status: "listed", note: "$29.99 → $26.99", title: "Tee" });
    expect(trayRowFromJob({ status: "dead", error: "bad size", item_key: "1", result: null }, { title: "Local", to: 10, from: 12 })).toMatchObject({ status: "failed", error: "bad size", title: "Local", note: "$12.00 → $10.00" });
    expect(trayRowFromJob({ status: "running", error: null, item_key: "1", result: null }).status).toBe("listing");
  });
  it("eBay refuses the floor move: the draft keeps its old floor", async () => {
    const d = deps({ draftPriceInfo: async () => ({ costBasis: null, offerFloor: 24, sku: null }), reviseFloor: vi.fn(async () => false) });
    await processPrice(job({ ...base, to: 20, minPrice: null, keepAboveOfferFloor: false }), d);
    expect(d.savePrice).toHaveBeenCalledWith("u1", "d1", 20, undefined);
  });
});

describe("price jobs: Best Offer floor eBay knows but Listflow doesn't (Dec 8 review)", () => {
  it("eBay refuses for the floor -> sets 80% of the new price, retries once, saves it", async () => {
    const reviseFloor = vi.fn(async () => true);
    const saveFloor = vi.fn(async () => null);
    const revisePrice = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: "The Best Offer auto-decline price must be less than the Buy It Now price." })
      .mockResolvedValueOnce({ ok: true });
    const d = deps({ draftPriceInfo: async () => ({ costBasis: null, offerFloor: null, sku: null }), reviseFloor, saveFloor, revisePrice });
    const out = await processPrice(job({ ...base, to: 20, minPrice: null, keepAboveOfferFloor: false }), d);
    expect(out.type).toBe("done");
    expect(reviseFloor).toHaveBeenCalledWith(conn, "123456789012", 15.99);
    expect(revisePrice).toHaveBeenCalledTimes(2);
    expect(d.savePrice).toHaveBeenCalledWith("u1", "d1", 20, 15.99);
  });
  it("floor moved on eBay but the price then failed -> the draft still learns the new floor", async () => {
    const reviseFloor = vi.fn(async () => true);
    const saveFloor = vi.fn(async () => null);
    const d = deps({
      draftPriceInfo: async () => ({ costBasis: null, offerFloor: 24, sku: null }),
      reviseFloor, saveFloor,
      revisePrice: async () => ({ ok: false, error: '"Regular" is not a valid Size Type' }),
    });
    const out = await processPrice(job({ ...base, to: 20, minPrice: null, keepAboveOfferFloor: false }), d);
    expect(out.type).toBe("dead");
    expect(saveFloor).toHaveBeenCalledWith("u1", "d1", 15.99);
    expect(d.savePrice).not.toHaveBeenCalled();
  });
  it("'usage limit' / 518 count as eBay's call limit", async () => {
    const out = await processPrice(job(base), deps({ revisePrice: async () => ({ ok: false, error: "Error 518: usage limit exceeded" }) }));
    expect(out).toMatchObject({ type: "retry", rateLimited: true });
  });
});

