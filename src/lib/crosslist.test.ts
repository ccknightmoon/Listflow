import { describe, expect, it } from "vitest";
import { buildCrossDraft, delistReminder, netAfterFees, normalizePlatforms, priceForNet, stripHtml } from "./crosslist";

describe("cross-listing helpers", () => {
  it("fee math per platform", () => {
    expect(netAfterFees("poshmark", 10)).toBe(7.05);
    expect(netAfterFees("poshmark", 40)).toBe(32);
    expect(netAfterFees("mercari", 40)).toBe(36);
    expect(netAfterFees("depop", 40)).toBe(38.23);
  });
  it("priceForNet is the lowest price that keeps the target", () => {
    for (const p of ["poshmark", "mercari", "depop"] as const) {
      for (const t of [5, 12.3, 30, 77.77]) {
        const price = priceForNet(p, t);
        expect(netAfterFees(p, price)).toBeGreaterThanOrEqual(t);
        expect(netAfterFees(p, Math.round((price - 0.01) * 100) / 100)).toBeLessThan(t);
      }
    }
  });
  it("draft keeps the eBay net and never prices under break-even", () => {
    const d = buildCrossDraft("poshmark", { title: "Lacoste Polo", description: "<p>Great polo</p><!--x-->", price: 40, ebayFeePercent: 13.6, floor: null, cost: 30, brand: "Lacoste", size: "L", photoUrls: [] });
    expect(d.keeps).toBeGreaterThanOrEqual(40 * 0.864);
    expect(d.price).toBeGreaterThanOrEqual(d.breakEven);
    expect(netAfterFees("poshmark", d.breakEven)).toBeGreaterThanOrEqual(30);
    expect(d.description).toContain("Great polo");
    expect(d.description).not.toContain("<");
  });
  it("depop gets hashtags; cheap posh warns", () => {
    expect(buildCrossDraft("depop", { title: "Tee", description: "", price: 20, ebayFeePercent: 13.6, floor: null, cost: 2, brand: "Nike", size: "M", photoUrls: [] }).description).toContain("#nike");
    expect(buildCrossDraft("poshmark", { title: "Tee", description: "", price: 8, ebayFeePercent: 13.6, floor: null, cost: 1, photoUrls: [] }).warning).toMatch(/2\.95/);
  });
  it("validation + reminders", () => {
    expect(normalizePlatforms(["poshmark", "depop"])).toEqual(["poshmark", "depop"]);
    expect(normalizePlatforms(["etsy"])).toEqual(["etsy"]);
    expect(normalizePlatforms(["vinted"])).toBeNull();
    expect(netAfterFees("etsy", 100)).toBe(90.05);
    expect(netAfterFees("etsy", priceForNet("etsy", 40))).toBeGreaterThanOrEqual(40);
    expect(delistReminder(["poshmark", "mercari", "depop"])).toBe("Remove it from Poshmark, Mercari and Depop now so it can't sell twice.");
    expect(delistReminder([])).toBeNull();
    expect(stripHtml("a<br>b &amp; c")).toBe("a\nb & c");
  });
});
