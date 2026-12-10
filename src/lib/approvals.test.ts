import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ASK_ALL, allAuto, approvalPatch, dropBenefitLines, expiresAt, offerBenefitLines, parseApprovalModes, recentlySkipped, stillMatches, relistBenefitLines, promotedBenefitLines, feedbackBenefitLines } from "@/lib/approvals";
import { describeAction } from "@/lib/approvals-view";
import { planPriceDrops, seasonHold, AGING_DEFAULTS, type AgingItem } from "@/lib/aging";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

describe("ask-first modes", () => {
  it("defaults to ask for everything, and anything odd means ask", () => {
    expect(parseApprovalModes(null)).toEqual(ASK_ALL);
    expect(parseApprovalModes({ price_drops: "yes", promoted: "auto" })).toEqual({ ...ASK_ALL, promoted: "auto" });
    expect(parseApprovalModes([1, 2])).toEqual(ASK_ALL);
  });
  it("patches all or one, and rejects bad values", () => {
    const all = approvalPatch(ASK_ALL, { all: "auto" });
    expect("values" in all && allAuto(all.values)).toBe(true);
    const one = approvalPatch(ASK_ALL, { watcher_offers: "auto" });
    expect("values" in one && one.values.watcher_offers).toBe("auto");
    expect("values" in one && one.values.price_drops).toBe("ask");
    expect(approvalPatch(ASK_ALL, { price_drops: "sometimes" })).toHaveProperty("error");
    expect(approvalPatch(ASK_ALL, null)).toHaveProperty("error");
  });
  it("waits almost a full day (a 10 AM wake-up still has time), feedback a week", () => {
    const h = (k: Parameters<typeof expiresAt>[0]) => (Date.parse(expiresAt(k, NOW)) - NOW) / 3_600_000;
    expect(h("watcher_offers")).toBe(23);
    expect(h("price_drops")).toBe(23);
    expect(h("buyer_feedback")).toBe(168);
  });
});

describe("benefit lines (only real numbers)", () => {
  it("adds up drops, watchers and what you give up", () => {
    const lines = dropBenefitLines([{ from: 40, to: 36, ageDays: 95, watchCount: 2 }, { from: 20, to: 18, ageDays: 120, watchCount: 0, sale: true }]);
    expect(lines[0]).toContain("2 items, listed 95–120 days, 2 watchers");
    expect(lines[1]).toContain("$54.00 (now $60.00)");
    expect(lines[2]).toContain("$6.00");
    expect(lines.some((l) => l.includes("eBay sale"))).toBe(true);
    expect(lines.some((l) => l.includes("Your store so far"))).toBe(false);
  });
  it("shows the store's own record only with enough history", () => {
    const l = (r: { drops: number; soldWithin14: number }) => dropBenefitLines([{ from: 10, to: 9, ageDays: 60, watchCount: 0 }], undefined, r);
    expect(l({ drops: 10, soldWithin14: 5 }).some((x) => x.includes("Your store"))).toBe(false);
    expect(l({ drops: 40, soldWithin14: 10 }).find((x) => x.includes("Your store"))).toContain("25%");
  });
  it("has lines for every kind, none for empty", () => {
    expect(offerBenefitLines([{ price: 30, offerPrice: 27 }])[1]).toContain("$27.00");
    expect(relistBenefitLines(0)).toEqual([]);
    expect(promotedBenefitLines(3, 4, 25)[1]).toContain("$1.00");
    expect(feedbackBenefitLines(2)[0]).toContain("2 buyers");
  });
});

describe("re-checks and skip memory", () => {
  it("only acts when eBay still shows the proposed prices", () => {
    expect(stillMatches({ from: 30, to: 27 }, { from: 30, to: 27 })).toBe(true);
    expect(stillMatches({ from: 30, to: 27 }, { from: 28, to: 25.2 })).toBe(false);
    expect(stillMatches({ from: 30, to: 27 }, undefined)).toBe(false);
  });
  it("remembers skips for 14 days", () => {
    const s = recentlySkipped([{ ebay_listing_id: "1", decided_at: daysAgo(3) }, { ebay_listing_id: "2", decided_at: daysAgo(20) }, { ebay_listing_id: null, decided_at: daysAgo(1) }], NOW);
    expect([...s]).toEqual(["1"]);
  });
});

describe("item lines on the Approvals screen", () => {
  it("reads in plain words", () => {
    expect(describeAction("price_drops", { from: 40, to: 36, ageDays: 95, watchCount: 2 })).toBe("$40.00 → $36.00 · 95 days listed, 2 watching");
    expect(describeAction("watcher_offers", { price: 30, offerPrice: 27, discountPercent: 10 })).toContain("Offer $27.00");
    expect(describeAction("smart_relist", { price: 15 })).toContain("$15.00");
    expect(describeAction("buyer_feedback", { text: "Thanks!" })).toContain("Thanks!");
  });
});

describe("safer price drops (upgrade 1 + seasonal)", () => {
  const base = { ...AGING_DEFAULTS, enabled: true, mode: "price" as const, steps: [{ days: 30, percent: 20 }] };
  const item = (p: Partial<AgingItem>): AgingItem => ({ listingId: "1", title: "Graphic tee", price: 100, listedAt: daysAgo(60), draftId: null, floor: 10, cost: null, ...p });
  it("caps one step at the set dollar amount", () => {
    const r = planPriceDrops({ ...base, maxStepDollars: 50 }, [item({ price: 1499.99, floor: 100 })], new Map(), NOW);
    expect(r.drops[0].to).toBe(1449.99);
    const small = planPriceDrops({ ...base, maxStepDollars: 50 }, [item({})], new Map(), NOW);
    expect(small.drops[0].to).toBe(80);
  });
  it("offers to watchers first, then cuts", () => {
    const w = planPriceDrops({ ...base, watchersFirst: true }, [item({ watchCount: 4 })], new Map(), NOW);
    expect(w.skipped[0].reason).toBe("has_watchers");
    const after = planPriceDrops({ ...base, watchersFirst: true }, [item({ watchCount: 4, offeredRecently: true })], new Map(), NOW);
    expect(after.drops).toHaveLength(1);
  });
  it("holds coats in winter and summer wear out of season", () => {
    expect(seasonHold("Wool winter coat", NOW)).toBe("in_season");
    expect(seasonHold("Linen shorts", NOW)).toBe("off_season");
    expect(seasonHold("Wool winter coat", Date.parse("2026-06-10T00:00:00Z"))).toBe("off_season");
    expect(seasonHold("Graphic tee", NOW)).toBeNull();
  });
});

describe("wiring (static checks)", () => {
  it("cron goes through ask-first; approving re-checks eBay before acting", () => {
    const cron = readFileSync("src/app/api/cron/snapshot-listings/route.ts", "utf8");
    expect(cron).toContain("runMorningAutomations(");
    expect(cron).not.toMatch(/\brunAging\(/);
    const srv = readFileSync("src/lib/approvals-server.ts", "utf8");
    expect(srv).toMatch(/decision", "pending"\)/);
    const exec = readFileSync("src/lib/approvals-exec.ts", "utf8");
    expect(exec).toContain("only");
  });
});
