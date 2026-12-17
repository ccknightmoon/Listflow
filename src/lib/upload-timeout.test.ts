import { describe, it, expect } from "vitest";
import { timedAuthFetch, UPLOAD_TIMEOUT_MESSAGE } from "./upload-timeout";

const hang = (_: RequestInfo | URL, init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    if (init?.signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });

describe("timedAuthFetch", () => {
  it("gives up on a frozen upload after the time limit", async () => {
    const f = timedAuthFetch(hang, async () => "tok", "key", 30);
    await expect(f("https://x/storage/v1/object/a", { method: "POST" })).rejects.toThrow(UPLOAD_TIMEOUT_MESSAGE);
  });

  it("adds the user's token and the api key", async () => {
    let seen: Headers | null = null;
    const ok = async (_: RequestInfo | URL, init?: RequestInit) => { seen = new Headers(init?.headers); return new Response("{}"); };
    const f = timedAuthFetch(ok, async () => "tok", "key", 1000);
    await f("https://x", { headers: { "x-upsert": "false" } });
    expect(seen!.get("Authorization")).toBe("Bearer tok");
    expect(seen!.get("apikey")).toBe("key");
    expect(seen!.get("x-upsert")).toBe("false");
  });

  it("keeps a caller's own abort as an abort, not a timeout", async () => {
    const ctl = new AbortController();
    const f = timedAuthFetch(hang, async () => "tok", "key", 5000);
    const p = f("https://x", { signal: ctl.signal });
    ctl.abort();
    await expect(p).rejects.toThrow(/abort/i);
  });
});
