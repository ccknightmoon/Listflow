// Batches list (Dec 14, 2026): every batch can be found again; finished ones move to Completed.
import { describe, it, expect } from "vitest";
import { sessionCard } from "@/lib/batch-session";
import { markNeedsWork, summarizeBatches, type JobRowLite } from "@/lib/jobs/summary";

const row = { id: "s1", created_at: "2026-12-14T01:00:00Z", updated_at: "2026-12-14T01:05:00Z", step: "review" };
const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `/api/photos/u/p-${i}.jpg` }));

describe("sessionCard", () => {
  it("grouped but not analysed yet (the leather jackets): needs work, shows the item count", () => {
    const c = sessionCard(row, { photos: photos(150), groups: [[0, 1], [2], [3], [4], [5]], results: [] }, new Map());
    expect(c).toMatchObject({ status: "needs", itemCount: 5, left: 5, photoCount: 150, cover: "/api/photos/u/p-0.jpg" });
    expect(c.line).toBe("5 items to check");
  });
  it("photos never sorted into items still need work", () => {
    const c = sessionCard({ ...row, step: "grouping" }, { photos: photos(3), groups: [] }, new Map());
    expect(c.status).toBe("needs");
    expect(c.line).toContain("not sorted");
  });
  it("every draft listed or scheduled (even from another screen) = done", () => {
    const c = sessionCard({ ...row, step: "results" }, { photos: photos(3), groups: [[0], [1], [2]], results: [{}, {}, {}], draftIds: { 0: "d0", 1: "d1", 2: "d2" }, listedUrls: { 0: "x" } }, new Map([["d1", true], ["d2", true]]));
    expect(c).toMatchObject({ status: "done", listed: 3, left: 0 });
  });
  it("an unknown draft counts as still to list (never hides work)", () => {
    const c = sessionCard({ ...row, step: "results" }, { photos: photos(2), groups: [[0], [1]], results: [{}, {}], draftIds: { 0: "d0", 1: "d1" } }, new Map([["d0", true]]));
    expect(c).toMatchObject({ status: "needs", left: 1, listed: 1 });
    expect(c.line).toBe("1 to list · 1 listed");
  });
  it("all handed to the server: the server batch's card shows it", () => {
    const c = sessionCard({ ...row, step: "results" }, { photos: photos(2), groups: [[0], [1]], results: [{}, {}], handedOff: [0, 1], serverBatchId: "b1" }, new Map());
    expect(c.status).toBe("server");
  });
});

const job = (batch: string, kind: JobRowLite["kind"], status: JobRowLite["status"], draft?: string): JobRowLite => ({ batch_id: batch, kind, status, created_at: "2026-12-14T00:00:00Z", draft_id: draft ?? null });

describe("markNeedsWork", () => {
  it("all drafts listed = completed; one still to list = needs work", () => {
    const rows = [job("a", "analyze", "done", "d1"), job("a", "publish", "done", "d1"), job("b", "analyze", "done", "d2"), job("b", "analyze", "done", "d3")];
    const out = markNeedsWork(summarizeBatches(rows), rows, new Map([["d1", "done"], ["d2", "done"], ["d3", "open"]]));
    expect(out.find((b) => b.batchId === "a")).toMatchObject({ needsWork: false, toList: 0 });
    expect(out.find((b) => b.batchId === "b")).toMatchObject({ needsWork: true, toList: 1 });
  });
  it("still running or a stopped analysis needs work; unknown drafts count as open", () => {
    const rows = [job("a", "analyze", "running"), job("b", "analyze", "dead"), job("c", "analyze", "done", "d9")];
    const out = markNeedsWork(summarizeBatches(rows), rows, new Map());
    expect(out.every((b) => b.needsWork)).toBe(true);
  });
});
