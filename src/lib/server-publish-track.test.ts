import { describe, expect, it } from "vitest";
import { trackServerPublish } from "./server-publish-track";

describe("trackServerPublish", () => {
  it("keeps following earlier runs when a new one starts", () => {
    let s = trackServerPublish(null, "auto1", "d1", 0);
    s = trackServerPublish(s, "listAll", "d2", 1);
    s = trackServerPublish(s, "queue", "d3", 2);
    expect([s.batchId, ...(s.extra ?? [])].sort()).toEqual(["auto1", "listAll", "queue"]);
    expect(s.byDraft).toEqual({ d1: 0, d2: 1, d3: 2 });
  });
  it("a draft sent again follows its newest run", () => {
    let s = trackServerPublish(null, "a", "d1", 0);
    s = trackServerPublish(s, "b", "d1", 0);
    expect(s.latest).toEqual({ d1: "b" });
    expect([s.batchId, ...(s.extra ?? [])]).toEqual(["a", "b"]);
  });
});
