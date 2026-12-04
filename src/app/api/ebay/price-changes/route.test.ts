import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";

const { state } = vi.hoisted(() => ({ state: { supabase: null as unknown } }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ user: { id: "u1" }, supabase: state.supabase, unauthorized: null }) }));

import { GET, POST, PATCH } from "@/app/api/ebay/price-changes/route";

const ID = "6f1d2c3b-1111-4222-8333-944455556666";
const rec = { id: ID, createdAt: new Date().toISOString(), items: [{ listingId: "110000000001", title: "A", from: 40, to: 36 }] };
const req = (method: string, body: unknown) => new Request("http://x", { method, body: JSON.stringify(body) });

beforeEach(() => { state.supabase = fakeSupabase({}).client; });

describe("/api/ebay/price-changes (undo record; never calls eBay)", () => {
  it("saves a valid change scoped to the seller, rejects junk", async () => {
    const fake = fakeSupabase({ price_change_batches: { data: null } });
    state.supabase = fake.client;
    expect(await (await POST(req("POST", rec))).json()).toMatchObject({ available: true, saved: true });
    const ins = fake.calls.find((c) => c.ops.some(([op]) => op === "insert"))!;
    expect(JSON.stringify(ins.ops)).toContain('"user_id":"u1"');
    expect((await POST(req("POST", { ...rec, items: [] }))).status).toBe(400);
  });
  it("reports unavailable (device-only undo) before migration 056", async () => {
    state.supabase = fakeSupabase({ price_change_batches: { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.price_change_batches' in the schema cache" } } }).client;
    expect(await (await GET()).json()).toEqual({ available: false, change: null });
    expect(await (await POST(req("POST", rec))).json()).toEqual({ available: false });
  });
  it("GET returns the newest change; PATCH marks it undone for this seller only", async () => {
    const fake = fakeSupabase({ price_change_batches: { data: [{ id: ID, items: rec.items, created_at: rec.createdAt, undone_at: null }] } });
    state.supabase = fake.client;
    const g = await (await GET()).json();
    expect(g.change).toMatchObject({ id: ID, items: rec.items });
    expect(await (await PATCH(req("PATCH", { id: ID }))).json()).toMatchObject({ undone: true });
    const up = fake.calls.find((c) => c.ops.some(([op]) => op === "update"))!;
    expect(up.ops).toContainEqual(["eq", ["user_id", "u1"]]);
    expect((await PATCH(req("PATCH", { id: "nope" }))).status).toBe(400);
  });
});
