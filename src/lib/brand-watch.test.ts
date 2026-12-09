import { describe, expect, it } from "vitest";
import { bootlegWatch, highRiskBrand, isKnownBrand } from "./brand-watch";
import { getListingReadiness } from "./listing-readiness";

describe("brand watch (plan items 15-16)", () => {
  it("knows brands; ordinary words aren't brands", () => {
    expect(isKnownBrand("Chanel")).toBe(true);
    expect(isKnownBrand("levis")).toBe(true);
    expect(isKnownBrand("Coach")).toBe(false); // also an ordinary word
    expect(isKnownBrand("Western")).toBe(false);
  });
  it("flags often-faked brands, not everyday ones", () => {
    expect(highRiskBrand("Louis Vuitton")).toBe("Louis Vuitton");
    expect(highRiskBrand("Vintage Supreme")).toBe("Supreme");
    expect(highRiskBrand("Coach")).toBe("Coach");
    expect(highRiskBrand("Nike")).toBeNull();
    expect(highRiskBrand("Carhartt")).toBeNull();
    expect(highRiskBrand(null)).toBeNull();
  });
  it("band merch is a reminder, not a stop", () => {
    expect(bootlegWatch("Gildan", "Nirvana In Utero 1993", null)).toBe("Nirvana");
    const r = getListingReadiness({ photoCount: 3, title: "Nirvana In Utero Tee XL", price: 40, condition: "Good - minor flaws", shippingMode: "calculated", brand: "Gildan", subject: "Nirvana" });
    expect(r.ready).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/bootlegged/);
  });
  it("readiness: other brand names and unconfirmed high-risk brands block listing", () => {
    const base = { photoCount: 3, price: 40, condition: "Good - minor flaws", shippingMode: "calculated" };
    expect(getListingReadiness({ ...base, title: "Chanel Style Tweed Jacket", brand: "Unbranded" }).blockers.join(" ")).toMatch(/other brand names/);
    expect(getListingReadiness({ ...base, title: "Gucci Belt Bag", brand: "Gucci" }).blockers.join(" ")).toMatch(/genuine/);
    expect(getListingReadiness({ ...base, title: "Gucci Belt Bag", brand: "Gucci", authenticityChecked: true }).ready).toBe(true);
    // Callers that don't pass a brand keep the old behaviour.
    expect(getListingReadiness({ ...base, title: "Chanel Style Tweed Jacket" }).ready).toBe(true);
  });
});
