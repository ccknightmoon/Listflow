import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";
import { fakeSupabase } from "@/test/fake-supabase";

const { state } = vi.hoisted(() => ({ state: { supabase: null as unknown } }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ user: { id: "u1" }, supabase: state.supabase, unauthorized: null as null | NextResponse }),
}));
vi.mock("@/lib/jobs/supabase-store", () => ({ serviceDb: () => state.supabase }));

import { GET, POST } from "@/app/api/drafts/route";
import { PATCH } from "@/app/api/drafts/[id]/route";

const ID = "6dbf996a-f066-459c-963c-91d578081875";
let fake: ReturnType<typeof fakeSupabase>;
beforeEach(() => {
  fake = fakeSupabase({ drafts: { data: [], count: 0 } });
  state.supabase = fake.client;
});

const orders = () => fake.calls.find((c) => c.table === "drafts")!.ops.filter(([m]) => m === "order").map(([, a]) => a[0]);

describe("GET /api/drafts", () => {
  it("only returns drafts that aren't on eBay", async () => {
    await GET(new Request("http://x/api/drafts") as never);
    expect(fake.calls[0].ops).toContainEqual(["is", ["ebay_listing_id", null]]);
  });

  it("default order is newest saved first with a stable tiebreak", async () => {
    await GET(new Request("http://x/api/drafts") as never);
    expect(orders()).toEqual(["created_at", "id"]);
  });

  it("'Last edited' sorts by updated_at", async () => {
    await GET(new Request("http://x/api/drafts?sort=edited") as never);
    expect(orders()).toEqual(["updated_at", "created_at", "id"]);
  });
});

describe("PATCH /api/drafts/[id]", () => {
  const patch = (body: unknown) =>
    PATCH(new Request(`http://x/api/drafts/${ID}`, { method: "PATCH", body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id: ID }) });

  it("a client save can never clear the eBay link (only server delist/relist can)", async () => {
    fake = fakeSupabase({ drafts: { data: { id: ID } } });
    state.supabase = fake.client;
    await patch({ title: "x", ebayListingId: null });
    const upd = fake.calls.find((c) => c.ops.some(([m]) => m === "update"))!;
    expect(upd.ops.find(([m]) => m === "update")![1][0]).not.toHaveProperty("ebay_listing_id");
  });

  it("can still record an item number", async () => {
    fake = fakeSupabase({ drafts: { data: { id: ID } } });
    state.supabase = fake.client;
    await patch({ ebayListingId: "168900000001" });
    const upd = fake.calls.find((c) => c.ops.some(([m]) => m === "update"))!;
    expect(upd.ops.find(([m]) => m === "update")![1][0]).toMatchObject({ ebay_listing_id: "168900000001" });
  });
});

describe("POST /api/drafts with the batch page's own id (Dec 23)", () => {
  const post = (body: unknown) => POST(new Request("http://x/api/drafts", { method: "POST", body: JSON.stringify(body) }) as never);
  /** insert answers in turn; the lookup by id finds `mine`. */
  function db(inserts: Array<{ data?: unknown; error?: unknown }>, mine: unknown) {
    const sent: Array<Record<string, unknown>> = [];
    state.supabase = {
      from: () => ({
        insert: ([row]: Array<Record<string, unknown>>) => { sent.push({ ...row }); const r = inserts.shift()!; return { select: async () => ({ data: r.data ?? null, error: r.error ?? null }) }; },
        select: () => { const c = { eq: () => c, maybeSingle: async () => ({ data: mine, error: null }) }; return c; },
      }),
    };
    return sent;
  }
  const dup = (what: string) => ({ error: { code: "23505", message: `duplicate key value violates unique constraint "${what}"` } });

  it("saves under that id", async () => {
    const sent = db([{ data: [{ id: ID }] }], null);
    expect((await (await post({ title: "Tee", saveId: ID })).json()).draft.id).toBe(ID);
    expect(sent[0].id).toBe(ID);
  });
  it("saved before, answer lost: gives back the same draft, whichever rule the database names first", async () => {
    for (const rule of ["drafts_pkey", "drafts_user_custom_sku_unique"]) {
      const sent = db([dup(rule)], { id: ID, photo_urls: ["https://x/a", "https://x/b"] });
      expect(await (await post({ title: "Tee", saveId: ID, customSku: "1800", photoUrls: ["https://x/b", "https://x/a", "https://x/c"] })).json()).toMatchObject({ alreadySaved: true, draft: { id: ID } });
      expect(sent).toHaveLength(1);
    }
  });
  it("the id belongs to another item (its photo moved here): a draft of its own", async () => {
    const sent = db([dup("drafts_pkey"), { data: [{ id: "new" }] }], { id: ID, photo_urls: ["https://x/x", "https://x/y", "https://x/z"] });
    expect((await (await post({ title: "Tee", saveId: ID, photoUrls: ["https://x/x", "https://x/q"] })).json()).draft.id).toBe("new");
    expect(sent[1]).not.toHaveProperty("id");
  });
  it("anything that isn't an id is ignored", async () => {
    const sent = db([{ data: [{ id: "new" }] }], null);
    await post({ title: "Tee", saveId: "1; drop" });
    expect(sent[0]).not.toHaveProperty("id");
  });
});
