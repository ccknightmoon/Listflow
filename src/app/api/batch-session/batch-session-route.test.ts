// No work lost (Dec 2026): the batch's server copy routes.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { memoryDb } from "@/test/memory-db";

const { state } = vi.hoisted(() => ({ state: { db: null as unknown, user: "u1" } }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ user: { id: state.user }, supabase: state.db, unauthorized: null as null | NextResponse }),
}));

import { GET } from "./route";
import { PUT, DELETE, GET as GET_ONE } from "./[id]/route";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
let m: ReturnType<typeof memoryDb>;
beforeEach(() => {
  m = memoryDb({ batch_sessions: [] }, { unique: [{ table: "batch_sessions", cols: ["id"], name: "batch_sessions_pkey" }] });
  state.db = m.db;
  state.user = "u1";
});
const put = async (id: string, body: unknown) => (await PUT(new Request(`http://x/api/batch-session/${id}`, { method: "PUT", body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id }) })).json();
const del = async (id: string) => (await DELETE(new Request(`http://x/api/batch-session/${id}`, { method: "DELETE" }) as never, { params: Promise.resolve({ id }) })).json();
const get = async () => (await GET(new NextRequest("http://x/api/batch-session"))).json();
const getOne = async (id: string) => (await GET_ONE(new NextRequest(`http://x/api/batch-session/${id}`), { params: Promise.resolve({ id }) })).json();

describe("batch server copy", () => {
  it("one batch by id (opening it from the Batches list): own and open only", async () => {
    await put(S1, { state: { step: "review", photos: [], groups: [[0]], results: [] } });
    expect((await getOne(S1)).session.state.step).toBe("review");
    state.user = "u2";
    expect((await getOne(S1)).session).toBeNull();
    state.user = "u1";
    await del(S1);
    expect((await getOne(S1)).session).toBeNull();
  });
  it("first save creates it, later saves update it, the latest open one comes back", async () => {
    expect(await put(S1, { state: { step: "results", photos: [], groups: [], results: [] }, doneKeys: [], step: "results", itemCount: 0, savedAt: 1000 })).toMatchObject({ ok: true });
    expect(await put(S1, { state: { step: "results", photos: [], groups: [[0]], results: [{}] }, doneKeys: ["0000"], savedAt: 2000 })).toMatchObject({ ok: true });
    expect(m.tables.batch_sessions).toHaveLength(1);
    expect(m.tables.batch_sessions[0]).toMatchObject({ user_id: "u1", done_keys: ["0000"] });
    const g = await get();
    expect(g.session.id).toBe(S1);
    expect(g.session.state.groups).toEqual([[0]]);
  });
  it("a heartbeat never creates a copy; it updates done keys and the time", async () => {
    expect(await put(S1, { doneKeys: ["0001"] })).toMatchObject({ ok: false, missing: true });
    expect(m.tables.batch_sessions).toHaveLength(0);
    await put(S1, { state: { step: "results" }, doneKeys: [] });
    const before = String(m.tables.batch_sessions[0].heartbeat_at);
    await new Promise((r) => setTimeout(r, 5));
    expect(await put(S1, { doneKeys: ["0001", "bad key"] })).toMatchObject({ ok: true });
    expect(m.tables.batch_sessions[0].done_keys).toEqual(["0001"]);
    expect(String(m.tables.batch_sessions[0].heartbeat_at) > before).toBe(true);
    expect(m.tables.batch_sessions[0].state).toEqual({ step: "results" }); // heartbeat leaves the copy alone
  });
  it("closing: never offered again and never reopened by a late save", async () => {
    await put(S1, { state: { step: "results" } });
    expect(await del(S1)).toMatchObject({ ok: true });
    expect((await get()).session).toBeNull();
    expect(await put(S1, { state: { step: "results", late: true } })).toMatchObject({ ok: false });
    expect(m.tables.batch_sessions).toHaveLength(1);
    expect(m.tables.batch_sessions[0].closed_at).toBeTruthy();
  });
  it("closing keeps a slim copy for Batches → Completed; the X keeps nothing", async () => {
    await put(S1, { state: { step: "results", photos: [{ url: "c.jpg" }, { url: "d.jpg" }], groups: [[0, 1]], draftIds: { 0: "d1" }, listedUrls: { 0: "u" }, results: [{ big: "x" }] } });
    await del(S1);
    expect(m.tables.batch_sessions[0].state).toEqual({ closed: true, groups: [[0]], draftIds: { 0: "d1" }, listedUrls: { 0: "u" }, cover: "c.jpg" });
    await put(S2, { state: { step: "results", groups: [[0]], draftIds: { 0: "d2" } } });
    await DELETE(new Request(`http://x/api/batch-session/${S2}?hide=1`, { method: "DELETE" }) as never, { params: Promise.resolve({ id: S2 }) });
    expect(m.tables.batch_sessions.find((r) => r.id === S2)?.state).toEqual({});
  });
  it("another seller's copy is never touched or shown", async () => {
    await put(S2, { state: { step: "upload" } });
    state.user = "u2";
    expect((await get()).session).toBeNull();
    await put(S2, { state: { step: "hijack" } });
    expect(m.tables.batch_sessions.filter((r) => r.id === S2).map((r) => r.state)).toEqual([{ step: "upload" }]);
  });
  // Dec 23: finished batches kept coming back when a new one was started.
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const seed = (id: string, h: number, state: unknown, over = {}) => m.tables.batch_sessions.push({ id, user_id: "u1", state, created_at: hoursAgo(h), updated_at: hoursAgo(h), saved_at: hoursAgo(h), heartbeat_at: hoursAgo(h), closed_at: null, ...over } as never);
  const draft = (id: string, over = {}) => (m.tables.drafts ??= []).push({ id, user_id: "u1", ebay_listing_id: null, ebay_scheduled_for: null, lot_parent_id: null, sold_at: null, ...over } as never);
  const getFor = async (phone: string) => (await GET(new NextRequest(`http://x/api/batch-session?phone=${phone}`))).json();
  const photo = (n: number) => ({ url: `p${n}.jpg`, hash: n.toString(16).padStart(4, "0").repeat(4) });

  it("a batch listed later from Drafts is closed by itself and never offered", async () => {
    seed(S1, 5, { step: "results", groups: [[0], [1]], results: [{}, {}], draftIds: { 0: "d1", 1: "d2" }, photos: [photo(1), photo(2)] });
    draft("d1", { ebay_listing_id: "1" }); draft("d2");
    expect((await get()).session.id).toBe(S1); // one still to list
    m.tables.drafts[1].ebay_listing_id = "2";
    const g = await getFor(S1);
    expect(g.session).toBeNull();
    expect(g.phone.state).toBe("closed");
    expect(m.tables.batch_sessions[0].state).toMatchObject({ closed: true, draftIds: { 0: "d1", 1: "d2" } });
  });
  it("Sel's Dec 13 batch: every item finished on the server, all listed -> closed", async () => {
    seed(S1, 50, { step: "results", groups: [[0], [1]], results: [{ pending: true }, { pending: true }], draftIds: {}, handedOff: [0, 1], serverBatchId: "b1", photos: [photo(1), photo(2)] });
    m.tables.listing_jobs = [0, 1].map((i) => ({ user_id: "u1", kind: "analyze", status: "done", batch_id: "b1", item_key: `000${i}`, draft_id: `d${i}` })) as never;
    draft("d0", { ebay_listing_id: "1" }); draft("d1", { ebay_listing_id: "2" });
    expect((await get()).session).toBeNull();
    expect(m.tables.batch_sessions[0].closed_at).toBeTruthy();
  });
  it("an item with no draft yet, or a failed check, keeps the batch open", async () => {
    seed(S1, 5, { step: "results", groups: [[0], [1]], results: [{}, {}], draftIds: { 0: "d1" }, photos: [photo(1), photo(2)] });
    draft("d1", { ebay_listing_id: "1" });
    expect((await get()).session.id).toBe(S1);
    const broken = memoryDb({ batch_sessions: [{ ...m.tables.batch_sessions[0], state: { groups: [[0]], draftIds: { 0: "d1" } } }] }, { failOn: (t) => (t === "drafts" ? { message: "down" } : null) });
    state.db = broken.db;
    expect((await get()).session.id).toBe(S1);
    expect(broken.tables.batch_sessions[0].closed_at).toBeNull();
  });
  it("a batch set aside by a newer one isn't offered by itself, even once the newer one is done; it stays open for Batches", async () => {
    seed(S1, 40, { step: "grouping", groups: [], results: [], photos: [photo(1)] });
    seed(S2, 2, { step: "results", groups: [[0]], results: [{}], draftIds: { 0: "d1" }, photos: [photo(9)] });
    draft("d1");
    expect((await get()).session.id).toBe(S2);
    m.tables.drafts[0].ebay_listing_id = "1";
    expect((await get()).session).toBeNull();
    expect(m.tables.batch_sessions.find((r) => r.id === S1)?.closed_at).toBeNull();
  });
  it("photos never sorted: closed when every photo is from a listed batch, kept when one isn't or an item isn't listed", async () => {
    seed(S2, 60, { step: "results", groups: [[0, 1]], results: [{}], draftIds: { 0: "d1" }, photos: [photo(1), photo(2)] });
    draft("d1", { ebay_listing_id: "1" });
    await del(S2);
    seed(S1, 40, { step: "grouping", groups: [], results: [], photos: [photo(1), photo(2), photo(0xff00)] });
    expect((await get()).session.id).toBe(S1);
    (m.tables.batch_sessions[1].state as { photos: unknown[] }).photos.pop();
    m.tables.drafts[0].ebay_listing_id = null;
    expect((await get()).session.id).toBe(S1);
    m.tables.drafts[0].ebay_listing_id = "1";
    expect((await get()).session).toBeNull();
  });
  it("a batch the server took over isn't called finished: the page finds it on Batches, and keeps photos the server never got", async () => {
    seed(S1, 1, { takenBy: "b9", takenIds: ["x"] }, { closed_at: hoursAgo(0) });
    expect((await getFor(S1)).phone).toEqual({ state: "unknown", at: null });
    expect(await getOne(S1)).toMatchObject({ session: null, takenBy: "b9", takenIds: ["x"] });
  });
  it("rejects bad ids", async () => {
    const res = await PUT(new Request("http://x", { method: "PUT", body: "{}" }) as never, { params: Promise.resolve({ id: "nope" }) });
    expect(res.status).toBe(400);
  });
});
