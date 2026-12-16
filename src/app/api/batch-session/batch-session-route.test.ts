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
  it("rejects bad ids", async () => {
    const res = await PUT(new Request("http://x", { method: "PUT", body: "{}" }) as never, { params: Promise.resolve({ id: "nope" }) });
    expect(res.status).toBe(400);
  });
});
