import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";

const { state, trading } = vi.hoisted(() => ({
  state: { supabase: null as unknown },
  trading: vi.fn(async (...args: unknown[]) => (void args, { status: 200, body: "<Ack>Success</Ack>" })),
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ user: { id: "u1" }, supabase: state.supabase, unauthorized: null }) }));
vi.mock("@/lib/ebay-connection", () => ({ requireEbayConnection: async () => ({ userId: "u1", ebayUserId: "s", refreshToken: "x", policies: {} }) }));
vi.mock("@/lib/ebay-inventory", async (orig) => ({
  ...(await orig<typeof import("@/lib/ebay-inventory")>()),
  tradingRequest: (...a: unknown[]) => trading(...a),
}));

import { POST } from "@/app/api/ebay/update-price/route";

const req = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) }) as never;
const ID = "123456789012";

beforeEach(() => {
  trading.mockClear();
  state.supabase = fakeSupabase({ drafts: { data: { cost_basis: 6 } } }).client;
});

describe("POST /api/ebay/update-price", () => {
  it("refuses prices under $0.99 without calling eBay", async () => {
    const r = await POST(req({ listingId: ID, price: 0.5 }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/0\.99/);
    expect(trading).not.toHaveBeenCalled();
  });

  it("refuses a price below the item's cost", async () => {
    const r = await POST(req({ listingId: ID, price: 4, draftId: "d1" }));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ floor: 6 });
    expect(trading).not.toHaveBeenCalled();
  });

  it("revises the price and updates only the seller's own draft", async () => {
    const fake = fakeSupabase({ drafts: { data: { cost_basis: 6 } } });
    state.supabase = fake.client;
    const r = await POST(req({ listingId: ID, price: 12.5, draftId: "d1" }));
    expect(await r.json()).toMatchObject({ success: true, price: 12.5 });
    expect(trading).toHaveBeenCalledTimes(1);
    expect(String(trading.mock.calls[0][1])).toContain("<StartPrice>12.50</StartPrice>");
    const update = fake.calls.find((c) => c.ops.some(([op]) => op === "update"))!;
    expect(update.ops).toContainEqual(["eq", ["user_id", "u1"]]);
  });

  it("rejects an invalid listing id", async () => {
    expect((await POST(req({ listingId: "abc", price: 10 }))).status).toBe(400);
  });

  it("bulk: refuses a price at/below the Best Offer floor or under the sent minimum (Dec 2026)", async () => {
    state.supabase = fakeSupabase({ drafts: { data: { cost_basis: 6, best_offer_floor: 85 } } }).client;
    const atFloor = await POST(req({ listingId: ID, price: 85, draftId: "d1", keepAboveOfferFloor: true }));
    expect(atFloor.status).toBe(400);
    expect((await atFloor.json()).error).toMatch(/Best Offer floor/);
    const underMin = await POST(req({ listingId: ID, price: 30, draftId: "d1", minPrice: 32 }));
    expect(underMin.status).toBe(400);
    expect(trading).not.toHaveBeenCalled();
    const ok = await POST(req({ listingId: ID, price: 85.01, draftId: "d1", keepAboveOfferFloor: true, minPrice: 85.01 }));
    expect(await ok.json()).toMatchObject({ success: true });
  });

  it("single price edits (no bulk flag) aren't blocked by the Best Offer floor", async () => {
    state.supabase = fakeSupabase({ drafts: { data: { cost_basis: 6, best_offer_floor: 85 } } }).client;
    expect(await (await POST(req({ listingId: ID, price: 50, draftId: "d1" }))).json()).toMatchObject({ success: true });
  });

  it("uses the price-only call first, so old item specifics can't block it (Dec 4 2026)", async () => {
    const r = await POST(req({ listingId: ID, price: 26.99 }));
    expect(await r.json()).toMatchObject({ success: true });
    expect(trading).toHaveBeenCalledTimes(1);
    expect(trading.mock.calls[0][0]).toBe("ReviseInventoryStatus");
  });

  it("falls back to the full revise once, and shows eBay's message decoded with what to do", async () => {
    const fail = `<Ack>Failure</Ack><Errors><ShortMessage>Bad</ShortMessage><LongMessage>&amp;quot;Regular&amp;quot; is not a valid Size Type for the Size.</LongMessage><ErrorCode>21919303</ErrorCode><SeverityCode>Error</SeverityCode></Errors>`;
    trading.mockImplementation(async () => ({ status: 200, body: fail }));
    const r = await POST(req({ listingId: ID, price: 26.99 }));
    expect(r.status).toBe(400);
    const err = (await r.json()).error as string;
    expect(err).toContain('"Regular" is not a valid Size Type');
    expect(err).not.toContain("&quot;");
    expect(err).toMatch(/Edit on eBay/);
    expect(trading.mock.calls.map((c) => c[0])).toEqual(["ReviseInventoryStatus", "ReviseFixedPriceItem"]);
    trading.mockImplementation(async () => ({ status: 200, body: "<Ack>Success</Ack>" }));
  });
  it("moves a Best Offer floor at/above the new price down, on eBay and in the draft", async () => {
    const fake = fakeSupabase({ drafts: { data: { cost_basis: 2, best_offer_floor: 16, suggested_price: 20 } } });
    state.supabase = fake.client;
    const r = await POST(req({ listingId: ID, price: 15, draftId: "d1" }));
    expect(await r.json()).toMatchObject({ success: true });
    expect(trading).toHaveBeenCalledTimes(2);
    expect(String(trading.mock.calls[0][1])).toContain("<MinimumBestOfferPrice currencyID=\"USD\">11.99</MinimumBestOfferPrice>");
    expect(String(trading.mock.calls[1][1])).toContain("<StartPrice>15.00</StartPrice>"); // price after the floor
    const update = fake.calls.find((c) => c.ops.some(([op]) => op === "update"))!;
    expect(JSON.stringify(update.ops)).toContain("\"best_offer_floor\":11.99");
  });

  it("leaves a floor that is still under the new price alone", async () => {
    state.supabase = fakeSupabase({ drafts: { data: { cost_basis: 2, best_offer_floor: 10, suggested_price: 20 } } }).client;
    await POST(req({ listingId: ID, price: 15, draftId: "d1" }));
    expect(trading).toHaveBeenCalledTimes(1);
  });
});
