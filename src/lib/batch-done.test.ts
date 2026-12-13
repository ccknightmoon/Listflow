import { describe, expect, it } from "vitest";
import { batchDoneSummary } from "./batch-done";

describe("batchDoneSummary", () => {
  it("all listed: done, headline and asking total", () => {
    const s = batchDoneSummary([
      { status: "listed", price: 79.99 },
      { status: "listed", price: 22.49 },
      { status: "listed", price: 29.99 },
    ]);
    expect(s).toMatchObject({ show: true, finished: true, listed: 3, needYou: 0, headline: "3 listed", asking: 132.47 });
  });

  it("not shown while something still needs review", () => {
    expect(batchDoneSummary([{ status: "listed" }, { status: "idle" }]).show).toBe(false);
    expect(batchDoneSummary([{ status: "listed" }, { pending: true }]).show).toBe(false);
    expect(batchDoneSummary([]).show).toBe(false);
    expect(batchDoneSummary([{ error: true }]).show).toBe(false);
  });

  it("still sending shows a live count, not finished", () => {
    const s = batchDoneSummary([{ status: "listed" }, { status: "listing" }, { status: "listing" }]);
    expect(s).toMatchObject({ show: true, finished: false, sending: 2, headline: "Sending 2 of 3…" });
  });

  it("failures and scheduled items", () => {
    const s = batchDoneSummary([
      { status: "listed" },
      { status: "listed", scheduledFor: "2026-12-15T13:00:00Z" },
      { status: "listed", scheduledFor: "2026-12-14T13:00:00Z" },
      { status: "error" },
      { error: true },
      { status: "idle", inLot: true },
    ]);
    expect(s).toMatchObject({ show: true, finished: true, listed: 1, scheduled: 2, needYou: 2, total: 5, firstScheduled: "2026-12-14T13:00:00Z" });
    expect(s.headline).toBe("3 listed or scheduled · 2 need you");
  });
});
