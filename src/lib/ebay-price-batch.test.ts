import { describe, it, expect, vi } from "vitest";
import { batchAccepted, createPriceBatcher, reviseInventoryStatusBatchXml } from "./ebay-price";

const ok4 = (ids: string[]) => `<ReviseInventoryStatusResponse><Ack>Success</Ack>${ids.map((i) => `<InventoryStatus><ItemID>${i}</ItemID></InventoryStatus>`).join("")}</ReviseInventoryStatusResponse>`;
const ids = ["111111111111", "222222222222", "333333333333", "444444444444", "555555555555"];

describe("bulk price drops: 4 listings per eBay call (Dec 8 review)", () => {
  it("XML carries each item and price", () => {
    const x = reviseInventoryStatusBatchXml([{ listingId: ids[0], price: 10 }, { listingId: ids[1], price: 12.5 }]);
    expect(x).toContain(`<ItemID>${ids[0]}</ItemID><StartPrice>10.00</StartPrice>`);
    expect(x).toContain(`<ItemID>${ids[1]}</ItemID><StartPrice>12.50</StartPrice>`);
  });
  it("only a clean Success naming every item counts", () => {
    const two = [{ listingId: ids[0] }, { listingId: ids[1] }];
    expect(batchAccepted(ok4([ids[0], ids[1]]), two)).toBe(true);
    expect(batchAccepted(ok4([ids[0]]), two)).toBe(false);
    expect(batchAccepted(ok4([ids[0], ids[1]]).replace("Success", "Warning").replace("</ReviseInventoryStatusResponse>", "<Errors><SeverityCode>Warning</SeverityCode></Errors></ReviseInventoryStatusResponse>"), two)).toBe(true);
    expect(batchAccepted(ok4([ids[0], ids[1]]).replace("Success", "PartialFailure"), two)).toBe(false);
    expect(batchAccepted(ok4([ids[0], ids[1]]).replace("Success", "Warning").replace("</ReviseInventoryStatusResponse>", "<Errors><SeverityCode>Error</SeverityCode></Errors></ReviseInventoryStatusResponse>"), two)).toBe(false);
  });
  it("5 changes together -> one 4-item call + one single; a refused group goes one by one", async () => {
    const sent: string[] = [];
    const send = vi.fn(async (xml: string) => { sent.push(xml); return { body: ok4(ids.slice(0, 4)) }; });
    const single = vi.fn(async () => ({ ok: true as const, method: "status" as const }));
    const b = createPriceBatcher({ run: (_k, fn) => fn(), send, single, waitMs: 5 });
    const res = await Promise.all(ids.map((id) => b.revise("u1", id, 20, null)));
    expect(res.every((r) => r.ok)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(single).toHaveBeenCalledTimes(1); // the 5th, alone

    const refused = vi.fn(async () => ({ body: "<Ack>Failure</Ack>" }));
    const single2 = vi.fn(async (id: string) => (id === ids[1] ? { ok: false as const, error: "nope" } : { ok: true as const, method: "status" as const }));
    const b2 = createPriceBatcher({ run: (_k, fn) => fn(), send: refused, single: single2, waitMs: 5 });
    const r2 = await Promise.all(ids.slice(0, 3).map((id) => b2.revise("u1", id, 20, null)));
    expect(r2.map((r) => r.ok)).toEqual([true, false, true]);
    expect(single2).toHaveBeenCalledTimes(3);
  });
  it("bad id or price never reaches eBay", async () => {
    const send = vi.fn();
    const b = createPriceBatcher({ run: (_k, fn) => fn(), send, single: vi.fn(), waitMs: 5 });
    expect(await b.revise("u1", "abc", 20, null)).toMatchObject({ ok: false });
    expect(await b.revise("u1", ids[0], 0.1, null)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  });
});
