import { describe, it, expect } from "vitest";
import { judgeOffer, suggestOfferAnswer, keepAfterFees } from "./offer-suggest";
import { offerAlertLine, buyerAlertMessage } from "./buyer-alerts-server";
import { answerAllPlan, applyExclusions, pastSalesLine } from "./offer-advice";
import { offerComps } from "./offer-comps";

const sure = (median: number, count = 4) => ({ median, count, confidence: "sure" as const });

describe("keepAfterFees", () => {
  it("takes eBay's cut and the cost off", () => {
    expect(keepAfterFees(30)).toBeCloseTo(30 - 30 * 0.136 - 0.4, 2);
    expect(keepAfterFees(30, 3)).toBeCloseTo(30 - 4.08 - 0.4 - 3, 2);
  });
});

describe("judgeOffer", () => {
  it("is good at or above the middle of sure past sales, whatever the % of asking", () => {
    const j = judgeOffer({ asking: 60, offer: 45, comps: sure(45) })!;
    expect(j.verdict).toBe("good");
    expect(j.reason).toContain("$45.00");
    expect(j.reason).toContain("75% of asking");
  });
  it("is fair within 10% under the middle, low further under", () => {
    expect(judgeOffer({ asking: 60, offer: 42, comps: sure(45) })!.verdict).toBe("fair");
    expect(judgeOffer({ asking: 60, offer: 36, comps: sure(45) })!.verdict).toBe("low");
  });
  it("ignores rough past sales", () => {
    expect(judgeOffer({ asking: 60, offer: 45, comps: { median: 45, count: 2, confidence: "rough" } })!.verdict).toBe("low");
  });
  it("falls back to floor and asking price", () => {
    expect(judgeOffer({ asking: 40, offer: 37 })!.verdict).toBe("good");
    expect(judgeOffer({ asking: 40, offer: 32 })!.verdict).toBe("fair");
    expect(judgeOffer({ asking: 40, offer: 25 })!.verdict).toBe("low");
    expect(judgeOffer({ asking: 40, offer: 15 })!.verdict).toBe("too_low");
  });
  it("is too low under the floor or when the seller keeps under $8", () => {
    expect(judgeOffer({ asking: 40, offer: 28, floor: 30 })!.verdict).toBe("too_low");
    const j = judgeOffer({ asking: 14, offer: 9 })!;
    expect(j.verdict).toBe("too_low");
    expect(j.reason).toContain("keep only");
    // A cheap item whose asking price already keeps under $8 isn't held to it.
    expect(judgeOffer({ asking: 9, offer: 8.5 })!.verdict).toBe("good");
  });
  it("holds firmer with 3+ watchers on a new listing, bends after 90 days with nobody watching", () => {
    expect(judgeOffer({ asking: 40, offer: 37, watchers: 4, ageDays: 10 })!.verdict).toBe("fair");
    expect(judgeOffer({ asking: 40, offer: 32, watchers: 0, ageDays: 120 })!.verdict).toBe("good");
    // Never lifts a too-low offer.
    expect(judgeOffer({ asking: 40, offer: 15, watchers: 0, ageDays: 200 })!.verdict).toBe("too_low");
  });
});

describe("suggestOfferAnswer with past sales", () => {
  it("accepts at or above the middle of sure past sales", () => {
    const s = suggestOfferAnswer({ asking: 60, offer: 46, comps: sure(45) })!;
    expect(s.action).toBe("accept");
  });
  it("counters near the middle when the asking price is high for what it sells for", () => {
    const s = suggestOfferAnswer({ asking: 80, offer: 40, comps: sure(45) })!;
    expect(s.action).toBe("counter");
    expect(s.counterPrice!).toBeLessThan(50);
    expect(s.reason).toContain("high for what this sells for");
  });
  it("counters partway to the middle when well under", () => {
    const s = suggestOfferAnswer({ asking: 55, offer: 30, comps: sure(45) })!;
    expect(s.action).toBe("counter");
    expect(s.counterPrice).toBeGreaterThan(30);
    expect(s.counterPrice).toBeLessThan(55);
  });
  it("rough past sales leave the old rules alone", () => {
    expect(suggestOfferAnswer({ asking: 60, offer: 46, comps: { median: 45, count: 2, confidence: "rough" } })!.action).toBe("counter");
  });
  it("never suggests accepting when the seller keeps under $8", () => {
    const s = suggestOfferAnswer({ asking: 12, offer: 9.5 })!;
    expect(s.action).toBe("counter");
    expect(s.reason).toContain("keep only");
  });
  it("never counters under the floor", () => {
    const s = suggestOfferAnswer({ asking: 60, offer: 30, floor: 48, comps: sure(45) })!;
    expect(s.counterPrice!).toBeGreaterThanOrEqual(48);
  });
});

describe("offer alert", () => {
  it("says the amount, the item and the % of asking; past sales only when sure", () => {
    expect(offerAlertLine({ offerPrice: 42, askingPrice: 50, title: "Carhartt Jacket" }, false)).toBe("$42.00 offer · Carhartt Jacket · 84% of asking");
    expect(offerAlertLine({ offerPrice: 42, askingPrice: 50, title: "Carhartt Jacket" }, true, 2)).toBe("$42.00 offer · Carhartt Jacket · 84% of asking · Near your past sales · ends in 2h");
  });
  it("one offer opens its own card", () => {
    expect(buyerAlertMessage("offers", [{ key: "a", title: "x", url: "/offers#offer-1" }]).url).toBe("/offers#offer-1");
    expect(buyerAlertMessage("offers", [{ key: "a", title: "x", url: "/offers#offer-1" }, { key: "b", title: "y" }]).url).toBe("/offers");
  });
});

describe("Answer all", () => {
  const sug = (action: "accept" | "counter" | "decline") => ({ action, reason: "" });
  it("leaves too-low offers and accepts without solid backing for the seller", () => {
    const { send, left } = answerAllPlan([
      { item: 1, sug: sug("accept"), verdict: "good", pct: 0.95, sure: false },
      { item: 2, sug: sug("accept"), verdict: "fair", pct: 0.8, sure: false },
      { item: 3, sug: sug("accept"), verdict: "good", pct: 0.75, sure: true },
      { item: 4, sug: sug("counter"), verdict: "too_low", pct: 0.6, sure: false },
      { item: 5, sug: sug("counter"), verdict: "low", pct: 0.6, sure: false },
    ]);
    expect(send.map((e) => e.item)).toEqual([1, 3, 5]);
    expect(left.map((e) => e.item)).toEqual([2, 4]);
  });
});

describe("Not like this one", () => {
  it("recomputes, and drops the comparison when too few are left", () => {
    const base = { brand: "Nike", itemType: "Hoodie", size: "M" };
    const sales = [30, 32, 34].map((price, i) => ({ ...base, listingId: `L${i}`, title: "Nike Hoodie", price, soldAt: new Date(Date.now() - 86_400_000 * (i + 1)).toISOString() }));
    const c = offerComps({ itemId: "1", title: "Nike Hoodie", ...base }, sales);
    expect(c.tier).toBe("brandKind");
    expect(pastSalesLine(c)).toBe("You sold 3 like it: $30–$34, middle $32");
    const after = applyExclusions(c, ["L0"])!;
    expect(after.tier).toBeNull();
    expect(after.emptyReason).toContain("took out");
  });
});
