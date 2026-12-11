import { describe, it, expect } from "vitest";
import { planListDrafts, listDraftsLines, parseCoverPick, imageKey, reorderPictures, lastChanceStart, lastChanceCandidates, lastChanceLines, LAST_CHANCE_DAYS } from "@/lib/advisor-round4";

const now = Date.parse("2026-12-11T12:00:00Z");
const d = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: "Vintage Tee", suggested_price: 20, condition: "Pre-owned", thumbnail_url: "t", photo_urls: ["a", "b"],
  brand: "Nike", description: "x", created_at: "2026-12-01T00:00:00Z", ...over,
});

describe("planListDrafts", () => {
  it("ready ones by value, held ones counted, too-new skipped", () => {
    const r = planListDrafts([d("a", { suggested_price: 10 }), d("b", { suggested_price: 30 }), d("c", { suggested_price: null }), d("new", { created_at: "2026-12-11T11:30:00Z" })], now);
    expect(r.ready.map((x) => x.id)).toEqual(["b", "a"]);
    expect(r.heldCount).toBe(1);
    expect(r.held.price).toBe(1);
  });
  it("caps the daily count", () => {
    expect(planListDrafts(Array.from({ length: 40 }, (_, i) => d(String(i))), now).ready).toHaveLength(25);
  });
  it("lines", () => {
    const l = listDraftsLines([{ suggested_price: 20 }, { suggested_price: 10 }], { price: 2, photo: 1 }, 9000);
    expect(l[0]).toBe("2 drafts ready to go, $30.00 asking in total.");
    expect(l[1]).toMatch(/free/);
    expect(l[2]).toBe("Not ready yet: 2 need a price, 1 needs a photo. Fix them in Drafts.");
    expect(listDraftsLines([], {}, null)).toEqual([]);
  });
});

describe("cover photos", () => {
  it("only sure picks that aren't already first", () => {
    expect(parseCoverPick({ index: 2, sure: true, why: "big back print" }, 5)).toEqual({ index: 2, why: "big back print" });
    expect(parseCoverPick({ index: 2, sure: false }, 5)).toBeNull();
    expect(parseCoverPick({ index: 0, sure: true }, 5)).toBeNull();
    expect(parseCoverPick({ index: 9, sure: true }, 5)).toBeNull();
    expect(parseCoverPick("nope", 5)).toBeNull();
  });
  it("matches eBay pictures by id, not size code", () => {
    expect(imageKey("https://i.ebayimg.com/00/s/MTYw/z/ABC123/$_57.JPG?set_id=1")).toBe("ABC123");
    const cur = ["https://i.ebayimg.com/00/s/x/z/A/$_1.JPG", "https://i.ebayimg.com/00/s/x/z/B/$_1.JPG", "https://i.ebayimg.com/00/s/x/z/C/$_1.JPG"];
    expect(reorderPictures(cur, "https://i.ebayimg.com/00/s/y/z/C/$_57.JPG")).toEqual([cur[2], cur[0], cur[1]]);
    expect(reorderPictures(cur, cur[0])).toBeNull();
    expect(reorderPictures(cur, "https://i.ebayimg.com/00/s/x/z/Z/$_1.JPG")).toBeNull();
  });
});

describe("last-chance auction", () => {
  it("starts at the floor, else 60% ending .99", () => {
    expect(lastChanceStart(30, 20)).toBe(20);
    expect(lastChanceStart(30, null)).toBe(17.99);
    expect(lastChanceStart(30, 35)).toBe(17.99);
    expect(lastChanceStart(1, null)).toBe(0.99);
  });
  it("year-old, no watchers, known age only", () => {
    const old = new Date(now - (LAST_CHANCE_DAYS + 10) * 86_400_000).toISOString();
    const base = { draftId: null, title: "t", price: 20, floor: null, listedAt: old, watchCount: 0 };
    const c = lastChanceCandidates([
      { ...base, listingId: "1" },
      { ...base, listingId: "2", watchCount: 1 },
      { ...base, listingId: "3", watchCount: null },
      { ...base, listingId: "4", listedAt: null },
      { ...base, listingId: "5", listedAt: new Date(now - 100 * 86_400_000).toISOString() },
      { ...base, listingId: "6", price: 3 },
    ], now);
    expect(c.map((x) => x.listingId)).toEqual(["1"]);
    expect(c[0].startPrice).toBe(11.99);
    expect(lastChanceLines(c)[0]).toMatch(/1 item live over a year/);
  });
});
