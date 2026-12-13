import { describe, it, expect, vi } from "vitest";
import { outOfCreditOutcome, CREDIT_WAIT_MS } from "@/lib/jobs/processors";
import { applyOutcome } from "@/lib/jobs/worker";
import { OUT_OF_CREDIT_MESSAGE, OUT_OF_CREDIT_WAITING, looksOutOfCredit } from "@/lib/ai-credit";
import type { Job } from "@/lib/jobs/types";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const job = (hoursOld: number) => ({ id: "j", user_id: "u", created_at: new Date(NOW - hoursOld * 3_600_000).toISOString(), attempts: 1, max_attempts: 5 }) as unknown as Job;

describe("out of AI credit", () => {
  it("waits 15 minutes (no attempt used) and alerts once", () => {
    const creditAlert = vi.fn(async () => {});
    expect(outOfCreditOutcome(job(1), { creditAlert }, NOW)).toEqual({ type: "later", ms: CREDIT_WAIT_MS, error: OUT_OF_CREDIT_WAITING });
    expect(creditAlert).toHaveBeenCalledWith("u");
  });
  it("gives up after 2 days", () => {
    expect(outOfCreditOutcome(job(49), {}, NOW)).toEqual({ type: "dead", error: OUT_OF_CREDIT_MESSAGE });
  });
  it("a waiting job keeps its note and its attempts", async () => {
    let patch: Record<string, unknown> = {};
    const store = { settle: async (_j: Job, p: Record<string, unknown>) => { patch = p; return true; } } as never;
    expect(await applyOutcome(store, job(1), { type: "later", ms: CREDIT_WAIT_MS, error: OUT_OF_CREDIT_WAITING }, NOW)).toBe("queued");
    expect(patch).toMatchObject({ status: "queued", attempts: 0, error: OUT_OF_CREDIT_WAITING });
    expect(looksOutOfCredit(OUT_OF_CREDIT_WAITING)).toBe(true);
  });
});
