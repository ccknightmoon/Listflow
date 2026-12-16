import { describe, expect, it } from "vitest";
import { batchItems, sessionDraftIds } from "./batch-items";
import { sessionCard, slimClosedState } from "./batch-session";
import { summarizeBatches } from "./jobs/summary";

describe("batch items for the Batches screen", () => {
  it("lowest SKU first, no SKU last, with eBay links", () => {
    const rows = [
      { id: "b", custom_sku: "1784", title: "Tee", thumbnail_url: null, ebay_listing_id: "111" },
      { id: "x", custom_sku: null, title: "", thumbnail_url: null, ebay_listing_id: null },
      { id: "a", custom_sku: "999", title: "Hoodie", thumbnail_url: "t.jpg", ebay_listing_id: null, ebay_scheduled_for: "2026-12-20T10:00:00Z" },
    ];
    const items = batchItems(rows);
    expect(items.map((i) => i.draftId)).toEqual(["a", "b", "x"]);
    expect(items[0].status).toBe("scheduled");
    expect(items[1]).toMatchObject({ status: "listed", url: "https://www.ebay.com/itm/111" });
    expect(items[2]).toMatchObject({ title: "Untitled", status: "draft", url: null });
  });
  it("reads a session's draft ids once each", () => {
    expect(sessionDraftIds({ draftIds: { 0: "d1", 1: "d2", 2: "d1", 3: "" } })).toEqual(["d1", "d2"]);
    expect(sessionDraftIds(null)).toEqual([]);
  });
});

describe("a finished in-app batch stays on the list", () => {
  it("keeps what the list needs, drops the rest", () => {
    const slim = slimClosedState({ groups: [[4, 5, 6], [7]], draftIds: { 0: "d1", 1: "d2" }, listedUrls: { 0: "u" }, cover: "c.jpg" });
    expect(slim).toEqual({ closed: true, groups: [[4], [7]], draftIds: { 0: "d1", 1: "d2" }, listedUrls: { 0: "u" }, cover: "c.jpg" });
    expect(slimClosedState({})).toEqual({});
  });
  it("shows as listed and closed, with its cover", () => {
    const slim = slimClosedState({ groups: [[0], [1]], draftIds: { 0: "d1", 1: "d2" }, listedUrls: {}, cover: "c.jpg" });
    const card = sessionCard({ id: "s", created_at: "2026-12-15T18:32:00Z", updated_at: "2026-12-16T00:57:00Z", step: "results" }, slim, new Map([["d1", true], ["d2", true]]));
    expect(card).toMatchObject({ closed: true, status: "done", line: "2 listed", cover: "c.jpg", itemCount: 2 });
  });
});

describe("last worked on", () => {
  it("lastAt is the newest change in the batch", () => {
    const [b] = summarizeBatches([
      { batch_id: "b", kind: "publish", status: "done", created_at: "2026-12-16T00:55:00Z", updated_at: "2026-12-16T01:05:00Z" },
      { batch_id: "b", kind: "publish", status: "done", created_at: "2026-12-16T00:55:01Z", updated_at: "2026-12-16T00:58:00Z" },
    ]);
    expect(b.lastAt).toBe("2026-12-16T01:05:00Z");
    expect(b.createdAt).toBe("2026-12-16T00:55:00Z");
  });
});

describe("withLive (Dec 16: shown as it is on eBay now)", async () => {
  const { withLive } = await import("@/lib/batch-items");
  const it0 = { draftId: "d", sku: "1780", title: "Old", thumbnail: "old.jpg", status: "listed" as const, url: "https://www.ebay.com/itm/1" };
  it("takes eBay's title and first photo", () => {
    expect(withLive(it0, { title: "New", pictures: ["new.jpg", "b.jpg"], status: "Active", quantitySold: 0, startTime: null })).toMatchObject({ title: "New", thumbnail: "new.jpg", status: "listed", live: true });
  });
  it("sold / ended / not started yet", () => {
    expect(withLive(it0, { title: "T", pictures: [], status: "Completed", quantitySold: 1, startTime: null }).status).toBe("sold");
    expect(withLive(it0, { title: "T", pictures: [], status: "Ended", quantitySold: 0, startTime: null }).status).toBe("ended");
    expect(withLive(it0, { title: "T", pictures: [], status: "Active", quantitySold: 0, startTime: "2099-01-01T00:00:00Z" }).status).toBe("scheduled");
  });
});
