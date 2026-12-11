import { describe, expect, it } from "vitest";
import { letterFromChest, waistFromMeasure } from "@/lib/no-tag";
import { listingPace, shouldRemind, reminderText } from "@/lib/listing-pace";
import { automationResults, resultLine } from "@/lib/automation-results";
import { suggestOfferAnswer, suggestionLabel } from "@/lib/offer-suggest";
import { carryFirstAsked, waitingLabel, smallDropIds } from "@/lib/approvals";
import { hasMeasurements, measureCandidates, markedNoTag, type MeasureRow } from "@/lib/listing-refresh";
import { sellingWords, sellingWordsPromptText, titleWords } from "@/lib/selling-words";
import { bestListTime, bestTimeLabel, bestTimePick } from "@/lib/best-list-time";
import { liveLotIdeas } from "@/lib/lots";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-11T12:00:00Z");
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();

describe("no-tag sizes", () => {
  it("picks a letter only near a size middle", () => {
    expect(letterFromChest(21, false)).toBe("M");
    expect(letterFromChest(26, true)).toBe("XL");
    expect(letterFromChest(18.5, false, true)).toBe("M");
    expect(letterFromChest(40, false)).toBeNull();
  });
  it("doubles a flat waist and refuses odd values", () => {
    expect(waistFromMeasure(16)).toBe("32");
    expect(waistFromMeasure(34)).toBe("34");
    expect(waistFromMeasure(8)).toBeNull();
  });
});

describe("listing pace", () => {
  it("counts this week and tips toward drafts", () => {
    const p = listingPace({ listedAt: [ago(1), ago(2), ago(10), null], draftsWaiting: 3, goal: 20, lastListedAt: ago(1) }, NOW);
    expect(p.thisWeek).toBe(2);
    expect(p.percent).toBe(10);
    expect(p.tip).toMatch(/3 drafts are ready/);
  });
  it("reminds after 3 quiet days, not twice in 3 days", () => {
    expect(shouldRemind({ goal: 20, daysSinceLast: 4 }, null, NOW)).toBe(true);
    expect(shouldRemind({ goal: 20, daysSinceLast: 2 }, null, NOW)).toBe(false);
    expect(shouldRemind({ goal: 0, daysSinceLast: 9 }, null, NOW)).toBe(false);
    expect(shouldRemind({ goal: 20, daysSinceLast: 9 }, ago(1), NOW)).toBe(false);
    expect(reminderText({ daysSinceLast: 5, draftsWaiting: 0 }).url).toBe("/batch-upload?camera=1");
  });
});

describe("automation results", () => {
  it("counts sales within 14 days of the first action", () => {
    const r = automationResults(
      [
        { kind: "price_drops", listingId: "a", at: ago(30) },
        { kind: "price_drops", listingId: "a", at: ago(20) },
        { kind: "price_drops", listingId: "b", at: ago(3) },
        { kind: "watcher_offers", listingId: "c", at: ago(40) },
      ],
      [{ listingId: "a", soldAt: ago(25), itemTotal: 30 }, { listingId: "c", soldAt: ago(5), itemTotal: 50 }],
      NOW,
    );
    const drops = r.find((x) => x.kind === "price_drops")!;
    expect(drops).toMatchObject({ items: 2, sold: 1, revenue: 30, waiting: 1, avgDaysToSell: 5 });
    expect(r.find((x) => x.kind === "watcher_offers")!.sold).toBe(0);
    expect(resultLine(drops)).toMatch(/2 items got a price drop: 1 sold/);
  });
});

describe("offer suggestions", () => {
  it("accepts close offers, declines lowballs, counters in between", () => {
    expect(suggestOfferAnswer({ asking: 40, offer: 37 })?.action).toBe("accept");
    expect(suggestOfferAnswer({ asking: 40, offer: 10 })?.action).toBe("decline");
    const c = suggestOfferAnswer({ asking: 40, offer: 24, floor: 30 })!;
    expect(c.action).toBe("counter");
    expect(c.counterPrice).toBe(32.99);
    expect(suggestionLabel(c)).toBe("Counter at $32.99");
  });
  it("accepts at the floor for old items", () => {
    expect(suggestOfferAnswer({ asking: 40, offer: 30, floor: 30, ageDays: 75 })?.action).toBe("accept");
  });
  it("never counters at or above the ask", () => {
    const c = suggestOfferAnswer({ asking: 10, offer: 8.5 })!;
    expect(c.action === "accept" || (c.counterPrice! < 10 && c.counterPrice! > 8.5)).toBe(true);
    expect(suggestOfferAnswer({ asking: null, offer: 5 })).toBeNull();
  });
});

describe("approval helpers", () => {
  it("keeps the first day asked across new plans", () => {
    const prev = [
      { listingId: "1", draftId: null, firstAskedAt: ago(3), proposalCreatedAt: ago(1) },
      { listingId: "2", draftId: null, firstAskedAt: null, proposalCreatedAt: ago(1) },
    ];
    expect(carryFirstAsked(prev, [{ listingId: "1", draftId: null }, { listingId: "2", draftId: null }, { listingId: "3", draftId: null }]))
      .toEqual([ago(3), ago(1), null]);
  });
  it("labels waiting days", () => {
    expect(waitingLabel(ago(2), NOW)).toBe("Waiting 2 days");
    expect(waitingLabel(ago(0.5), NOW)).toBeNull();
    expect(waitingLabel(5, NOW)).toBeNull();
  });
  it("only small drops under $150 go on their own", () => {
    const items = [{ id: "a", from: 30, to: 27 }, { id: "b", from: 30, to: 20 }, { id: "c", from: 200, to: 198 }];
    expect(smallDropIds(items, 3)).toEqual(["a"]);
    expect(smallDropIds(items, 0)).toEqual([]);
  });
});

describe("measurements fix list", () => {
  const row = (over: Partial<MeasureRow>): MeasureRow => ({
    id: "x", custom_sku: null, title: "Tee", thumbnail_url: null, ebay_listing_id: "1", ebay_listed_at: ago(10), sold_at: null,
    suggested_price: 20, brand: "Nike", size: "L", item_specifics: null, item_type: "T-Shirts", description: null, ...over,
  } as MeasureRow);
  it("finds measurements in saved data or text", () => {
    expect(hasMeasurements({ description: "<p>Pit to pit: 21 in</p>" })).toBe(true);
    expect(hasMeasurements({ item_specifics: { measurements: [{ k: 1 }] } })).toBe(true);
    expect(hasMeasurements({ description: "Great shirt" })).toBe(false);
  });
  it("lists live clothing without measurements, priciest first", () => {
    const out = measureCandidates([
      row({ id: "a", suggested_price: 10 }),
      row({ id: "b", suggested_price: 50 }),
      row({ id: "c", description: "Length 28" }),
      row({ id: "d", sold_at: ago(1) }),
    ], () => true);
    expect(out.map((c) => c.id)).toEqual(["b", "a"]);
    expect(markedNoTag({ noTag: true })).toBe(true);
    expect(markedNoTag(null)).toBe(false);
  });
});

describe("selling words", () => {
  it("drops size, color and kind words", () => {
    expect(titleWords("Vintage Single Stitch Black T-Shirts Size XL 1990s")).toEqual(["vintage", "single", "stitch", "1990s"]);
  });
  it("finds words that sell more than they sit, per type", () => {
    const sold = ["Vintage Band Tee Single Stitch", "Vintage Racing Tee Single Stitch", "Vintage Tour Tee", "Band Tee Single Stitch"]
      .map((title) => ({ title, item_type: "T-Shirts", sold: true }));
    const unsold = ["Blank Tee", "Plain Tee", "Band Tee", "Graphic Tee", "Vintage Tee"].map((title) => ({ title, item_type: "T-Shirts", sold: false }));
    const g = sellingWords([...sold, ...unsold]);
    expect(g[0].itemType).toBe("T-Shirts");
    expect(g[0].words.map((w) => w.word)).toEqual(expect.arrayContaining(["single", "stitch", "vintage"]));
    expect(sellingWordsPromptText(g)).toMatch(/T-Shirts: /);
    expect(sellingWordsPromptText([])).toBe("");
  });
  it("needs enough sales per type", () => {
    expect(sellingWords([{ title: "Vintage Tee", item_type: "T-Shirts", sold: true }])).toEqual([]);
  });
});

describe("best time to list", () => {
  it("needs 10 sales", () => {
    expect(bestListTime(Array.from({ length: 5 }, (_, i) => new Date(2026, 10, i + 1, 20)))).toBeNull();
  });
  it("lists an hour before the busy block on the busy day", () => {
    // Sundays (Nov 1, 8, 15, 22, 29 2026) around 8-10 PM local, plus a few others.
    const sundays = [1, 8, 15, 22, 29, 1, 8].map((d) => new Date(2026, 10, d, 21, 30));
    const others = [new Date(2026, 10, 3, 10), new Date(2026, 10, 5, 14), new Date(2026, 10, 12, 22)];
    const b = bestListTime([...sundays, ...others])!;
    expect(b.busyDay).toBe(0);
    expect(b.busyHour).toBe(21);
    expect(bestTimeLabel(b)).toBe("Sunday 8 PM");
    const pick = bestTimePick(b, new Date(2026, 11, 9, 12)); // a Wednesday
    expect(pick.at.getDay()).toBe(0);
    expect(pick.at.getHours()).toBe(20);
    expect(pick.at.getDate()).toBe(13);
  });
});

describe("live lot ideas", () => {
  it("only old cheap live items of the same kind and size", () => {
    const it0 = (id: string, days: number, price = 6) => ({ id, price, itemType: "T-Shirts", size: "L", listedAt: ago(days) });
    const g = liveLotIdeas([it0("a", 120), it0("b", 100), it0("c", 30), it0("d", 200, 25)], 10, NOW);
    expect(g).toHaveLength(1);
    expect(g[0].map((x) => x.id).sort()).toEqual(["a", "b"]);
  });
});
