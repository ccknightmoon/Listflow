import { describe, expect, it } from "vitest";
import { batchesWithFinishedReads, reviewReadyMessage } from "@/lib/review-ready-server";
import { resolveNotifications } from "@/lib/notifications";

describe("review ready alert", () => {
  it("picks batches where a photo read finished", () => {
    expect(batchesWithFinishedReads([
      { kind: "analyze", outcome: "done", userId: "u", batchId: "b1" },
      { kind: "analyze", outcome: "done", userId: "u", batchId: "b1" },
      { kind: "analyze", outcome: "queued", userId: "u", batchId: "b2" },
      { kind: "publish", outcome: "done", userId: "u", batchId: "b3" },
    ])).toEqual([{ userId: "u", batchId: "b1" }]);
  });
  it("says how many wait and that nothing is listed", () => {
    const m = reviewReadyMessage(12, "abc");
    expect(m.title).toBe("12 items ready to review");
    expect(m.body).toContain("Nothing is listed");
    expect(m.url).toBe("/batches?batch=abc");
    expect(reviewReadyMessage(1, "x").title).toBe("1 item ready to review");
  });
  it("comes right away by default", () => {
    expect(resolveNotifications(null).types.reviewReady).toBe("now");
  });
});
