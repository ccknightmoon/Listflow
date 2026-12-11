import { describe, it, expect } from "vitest";
import { formatMetric, metricNumber, parseStandardsProfile, sellerStandardsPath, summarizeStandards } from "@/lib/seller-standards";

const profile = (level: string, metrics: unknown[]) => ({ standardsLevel: level, program: "PROGRAM_US", cycle: { cycleType: "CURRENT" }, metrics });

describe("seller standards", () => {
  it("path", () => {
    expect(sellerStandardsPath("PROJECTED")).toBe("/sell/analytics/v1/seller_standards_profile/PROGRAM_US/PROJECTED");
  });

  it("reads any value shape", () => {
    expect(metricNumber(720)).toBe(720);
    expect(metricNumber({ value: "45" })).toBe(45);
    expect(metricNumber({ numerator: 1, denominator: 200 })).toBe(0.005);
    expect(metricNumber({ value: { amount: "812.50", currency: "USD" } })).toBe(812.5);
    expect(metricNumber(null)).toBeNull();
  });

  it("flags close and over limits; volume shortfalls are separate", () => {
    const p = parseStandardsProfile(profile("ABOVE_STANDARD", [
      { metricKey: "MIN_TXN_COUNT", name: "Transactions", type: "NUMBER", value: 45, thresholdLowerBound: 100, level: "ABOVE_STANDARD" },
      { metricKey: "DEFECTIVE_TRANSACTION_RATE", name: "Transaction defect rate", type: "FRACTION", value: { numerator: 2, denominator: 450 }, thresholdUpperBound: 0.005 },
      { metricKey: "SHIPPING_MISS_RATE", name: "Late shipment rate", type: "FRACTION", value: 0.04, thresholdUpperBound: 0.03 },
      { metricKey: "CLAIMS_SAF_RATE", name: "Cases closed without seller resolution", value: 0, thresholdUpperBound: 0.003 },
    ]), "CURRENT");
    expect(p.level).toBe("ABOVE_STANDARD");
    const by = Object.fromEntries(p.metrics.map((m) => [m.key, m.status]));
    expect(by).toEqual({ MIN_TXN_COUNT: "short", DEFECTIVE_TRANSACTION_RATE: "close", SHIPPING_MISS_RATE: "over", CLAIMS_SAF_RATE: "ok" });
    const late = p.metrics.find((m) => m.key === "SHIPPING_MISS_RATE")!;
    expect(formatMetric(late, late.value)).toBe("4%");
    expect(formatMetric(late, late.limit)).toBe("3%");
    const s = summarizeStandards(p, null);
    expect(s.tone).toBe("bad");
    expect(s.warnings[0]).toMatch(/^Late shipment rate: 4% — over eBay's limit of 3%/);
    expect(s.shortfalls).toEqual(["Transactions: 45 of 100 needed"]);
  });

  it("percent-unit rates keep their scale", () => {
    const p = parseStandardsProfile(profile("TOP_RATED", [{ metricKey: "DEFECTIVE_TRANSACTION_RATE", name: "Defects", value: 0.2, thresholdUpperBound: 0.5 }]), "CURRENT");
    expect(formatMetric(p.metrics[0], p.metrics[0].value)).toBe("0.2%");
    expect(p.metrics[0].status).toBe("ok");
  });

  it("headline warns when the next check would drop a level", () => {
    const cur = parseStandardsProfile(profile("TOP_RATED", []), "CURRENT");
    const proj = parseStandardsProfile(profile("ABOVE_STANDARD", []), "PROJECTED");
    const s = summarizeStandards(cur, proj);
    expect(s.tone).toBe("watch");
    expect(s.headline).toBe("Top Rated now, but on track for Above Standard at the next check (the 20th).");
    expect(summarizeStandards(cur, cur).headline).toBe("Top Rated. Everything is inside eBay's limits.");
    expect(summarizeStandards(null, null).headline).toMatch(/hasn't rated/);
  });
});
