import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { rateTier } from "@/lib/rate-limit-policy";
import { handleWake } from "./wake";

const good = "a".repeat(64);

describe("one-minute worker wake", () => {
  it("starts the worker for the database's own token", async () => {
    const start = vi.fn(async () => true);
    expect(await handleWake(good, { verify: async (t) => t === good, start })).toEqual({ status: 200, body: { started: true } });
    expect(start).toHaveBeenCalledTimes(1);
  });
  it("turns everyone else away without starting anything", async () => {
    const start = vi.fn(async () => true);
    const verify = vi.fn(async () => false);
    expect((await handleWake(null, { verify, start })).status).toBe(401);
    expect((await handleWake("short", { verify, start })).status).toBe(401);
    expect(verify).not.toHaveBeenCalled();
    expect((await handleWake("b".repeat(64), { verify, start })).status).toBe(401);
    expect((await handleWake(good, { verify: async () => { throw new Error("db down"); }, start })).status).toBe(401);
    expect(start).not.toHaveBeenCalled();
  });
  it("is reachable without a login and not rate limited", () => {
    expect(readFileSync("src/proxy.ts", "utf8")).toContain('"/api/jobs/wake"');
    expect(rateTier("/api/jobs/wake")).toBe("skip");
  });
});
