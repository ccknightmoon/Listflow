import { describe, it, expect } from "vitest";
import { seasonalTips, type TipSale } from "./seasonal-tips";

const S = (ym: string, itemType: string): TipSale => ({ soldAt: `${ym}-15T00:00:00Z`, itemType, price: 30 });

describe("seasonal sourcing tips", () => {
  it("not enough history = general patterns, clearly labelled", () => {
    const r = seasonalTips([S("2026-11", "Hoodie")], Date.parse("2026-11-20T00:00:00Z"));
    expect(r.enoughHistory).toBe(false);
    expect(r.window).toBe("Nov–Dec");
    expect(r.tips[0].source).toBe("general");
    expect(r.tips.map((t) => t.label)).toContain("Hoodies & sweatshirts");
    expect(r.tips[0].text).toContain("not your data yet");
  });
  it("from your own sales: what sells more in this + next month than usual", () => {
    const sales: TipSale[] = [];
    for (const ym of ["2025-11", "2025-12"]) for (let i = 0; i < 6; i++) sales.push(S(ym, "Hoodie"));
    for (const ym of ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]) { sales.push(S(ym, "Hoodie")); for (let i = 0; i < 4; i++) sales.push(S(ym, "T-Shirt")); }
    const r = seasonalTips(sales, Date.parse("2026-11-10T00:00:00Z"));
    expect(r.enoughHistory).toBe(true);
    expect(r.tips[0]).toMatchObject({ label: "Hoodie", source: "yours" });
    expect(r.tips[0].lift).toBeGreaterThan(2);
    expect(r.tips.some((t) => t.label === "T-Shirt")).toBe(false);
  });
});
