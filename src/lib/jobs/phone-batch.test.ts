// iPhone photo app: the batch's group job waits for the phone's photos.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MemoryJobStore } from "./memory-store";
import { processGroup, type ProcessorDeps } from "./processors";
import { PHONE_GIVE_UP_MS } from "@/lib/phone-app";
import { proxy } from "@/proxy";
import { POST as batch } from "@/app/api/app/batch/route";
import { POST as finish } from "@/app/api/app/finish/route";
import type { Job } from "./types";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const photos = [0, 1, 2].map((i) => `/api/photos/${USER}/app-b-000${i}.jpg`);
const job = (ageMs: number): Job => ({
  id: "j1", user_id: USER, batch_id: "b", item_key: "batch", kind: "group", status: "running", attempts: 1, max_attempts: 3, run_after: "", locked_until: null, lease_token: "t",
  input: { photoUrls: photos, times: [1, 2, 3], phone: true }, result: null, draft_id: null, error: null, created_at: new Date(Date.now() - ageMs).toISOString(), updated_at: "", finished_at: null,
});
const run = (have: number[] | Error, ageMs = 0) => {
  const saveInput = vi.fn(async () => {});
  const deps = { store: new MemoryJobStore(), apiKey: "", saveInput, phoneArrived: async () => { if (have instanceof Error) throw have; return { have: new Set(have), lastAt: 0 }; } } as unknown as ProcessorDeps;
  return { saveInput, out: processGroup(job(ageMs), {} as never, deps) };
};

describe("group job of a phone batch", () => {
  it("waits without using a try while photos are missing or storage can't be read", async () => {
    expect(await run([0, 1]).out).toMatchObject({ type: "later", error: "2 of 3 photos have arrived from the iPhone app" });
    expect(await run(new Error("down")).out).toMatchObject({ type: "later" });
  });
  it("goes on once all are in (stops waiting first)", async () => {
    const r = run([0, 1, 2]);
    expect(await r.out).toMatchObject({ type: "dead", error: expect.stringContaining("OPENAI_API_KEY") }); // past the wait
    expect(r.saveInput).toHaveBeenCalledWith(expect.anything(), { photoUrls: photos, times: [1, 2, 3], missingPhotos: 0 });
  });
  it("after 12 quiet hours: sorts what came, or ends quietly when nothing did", async () => {
    const r = run([0, 2], PHONE_GIVE_UP_MS + 1000);
    await r.out;
    expect(r.saveInput).toHaveBeenCalledWith(expect.anything(), { photoUrls: [photos[0], photos[2]], times: [1, 3], missingPhotos: 1 });
    expect(await run([], PHONE_GIVE_UP_MS + 1000).out).toMatchObject({ type: "done", result: { skipped: expect.any(String) } });
  });
});

describe("the app's routes need a sign-in", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://proj.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "k";
  });
  it.each([["batch", batch], ["finish", finish]])("%s without a token is refused", async (name, post) => {
    const res = await post(new NextRequest(`https://x.test/api/app/${name}`, { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ signIn: true });
  });
  it("the proxy lets them through to that check, and still stops the rest", async () => {
    const through = await proxy(new NextRequest("https://x.test/api/app/batch", { method: "POST" }));
    expect(through.headers.get("x-middleware-next")).toBe("1");
    expect((await proxy(new NextRequest("https://x.test/api/drafts"))).status).toBe(401);
  });
});
