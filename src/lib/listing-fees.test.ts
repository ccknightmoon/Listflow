import { describe, expect, it } from "vitest";
import { estimateFees, insertionFeesPaid, isStorePlan, planFromSubscription, trimCandidates } from "./listing-fees";
import { parseSpeedSettings, speedPatch } from "./speed-settings";

describe("planFromSubscription", () => {
  it("reads Account API store levels", () => {
    expect(planFromSubscription({ subscriptions: [{ subscriptionType: "EBAY_STORE", subscriptionLevel: "BASIC" }] })).toBe("basic");
    expect(planFromSubscription({ subscriptions: [{ subscriptionType: "EBAY_STORE", subscriptionLevel: "STARTER" }] })).toBe("starter");
    expect(planFromSubscription({ subscriptions: [{ subscriptionType: "EBAY_STORE", subscriptionLevel: "Premium" }] })).toBe("premium");
  });
  it("reads eBay's STORE_PLAN type and Featured (= Premium) level", () => {
    expect(planFromSubscription({ subscriptions: [{ subscriptionType: "STORE_PLAN", subscriptionLevel: "Featured", term: 1 }] })).toBe("premium");
    expect(planFromSubscription({ subscriptions: [{ subscriptionType: "STORE_PLAN", subscriptionLevel: "Basic" }] })).toBe("basic");
  });
  it("reads GetUser-style codes", () => {
    expect(planFromSubscription("EBayStoreFeatured")).toBe("premium");
    expect(planFromSubscription("EBayStoreAnchor")).toBe("anchor");
  });
  it("no store in a real list = none; nothing readable = null", () => {
    expect(planFromSubscription({ subscriptions: [{ subscriptionType: "SELLING_MANAGER", subscriptionLevel: "PRO" }] })).toBe("none");
    expect(planFromSubscription({})).toBeNull();
    expect(planFromSubscription(null)).toBeNull();
  });
});

describe("estimateFees", () => {
  it("Basic store with 1,176 live listings pays for 176", () => {
    const e = estimateFees("basic", 1176, 12.5);
    expect(e.over).toBe(176);
    expect(e.monthlyCost).toBe(44);
    expect(e.verdict).toBe("over");
    expect(e.paidLast30).toBe(12.5);
    expect(e.message).toContain("$44.00");
  });
  it("close and under", () => {
    expect(estimateFees("basic", 950, null).verdict).toBe("close");
    expect(estimateFees("premium", 1176, null).verdict).toBe("under");
    expect(estimateFees("premium", 1176, null).monthlyCost).toBe(0);
  });
});

describe("insertionFeesPaid", () => {
  it("sums insertion fees in the window, net of credits", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    const ledger = [
      { type: "NON_SALE_CHARGE", feeType: "INSERTION_FEE", amountCents: -25, date: "2026-12-01T00:00:00Z" },
      { type: "NON_SALE_CHARGE", feeType: "INSERTION_FEE", amountCents: -25, date: "2026-12-02T00:00:00Z" },
      { type: "NON_SALE_CHARGE", feeType: "INSERTION_FEE", amountCents: 25, date: "2026-12-03T00:00:00Z" },
      { type: "NON_SALE_CHARGE", feeType: "AD_FEE", amountCents: -300, date: "2026-12-03T00:00:00Z" },
      { type: "NON_SALE_CHARGE", feeType: "INSERTION_FEE", amountCents: -25, date: "2026-10-01T00:00:00Z" },
    ];
    expect(insertionFeesPaid(ledger, now - 30 * 86_400_000, now)).toBe(0.25);
  });
});

describe("trimCandidates", () => {
  const now = Date.parse("2026-12-10T00:00:00Z");
  const old = "2026-04-01T00:00:00Z";
  const base = { draftId: null, title: "Tee", price: 10, listedAt: old, views: 1, watchers: 0 };
  it("keeps old, unwatched, unseen items, cheapest first", () => {
    const r = trimCandidates([
      { ...base, listingId: "1", price: 20 },
      { ...base, listingId: "2", price: 8 },
      { ...base, listingId: "3", watchers: 2 },
      { ...base, listingId: "4", views: 40 },
      { ...base, listingId: "5", listedAt: "2026-11-01T00:00:00Z" },
      { ...base, listingId: "6", listedAt: null },
      { ...base, listingId: "7", views: null },
    ], now);
    expect(r.map((c) => c.listingId)).toEqual(["2", "7", "1"]);
    expect(r[1].reason).toContain("views unknown");
  });
});

describe("storePlan setting", () => {
  it("parses and patches", () => {
    expect(isStorePlan("basic")).toBe(true);
    expect(isStorePlan("gold")).toBe(false);
    expect(parseSpeedSettings({ storePlan: "basic" }).storePlan).toBe("basic");
    expect(parseSpeedSettings({ storePlan: "x" }).storePlan).toBeNull();
    expect(speedPatch({ storePlan: "starter" })).toEqual({ values: { storePlan: "starter" } });
    expect(speedPatch({ storePlan: null })).toEqual({ values: { storePlan: null } });
    expect("error" in speedPatch({ storePlan: "gold" })).toBe(true);
  });
});
