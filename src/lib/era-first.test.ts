import { describe, it, expect } from "vitest";
import { eraFirst, seoTitle } from "./seo-title";
import { brandFirst } from "./listing-enrich";

// Dec 15, 2026, Sel: the era goes first in the title, brand right after it.
describe("era first in titles", () => {
  it("moves era words from the middle to the front", () => {
    expect(eraFirst("Harley-Davidson Ft. Lauderdale Vintage 2000s Double Sided T-Shirt Men's Size XL"))
      .toBe("Vintage 2000s Harley-Davidson Ft. Lauderdale Double Sided T-Shirt Men's Size XL");
    expect(eraFirst("Ashworth Olympia Fields U.S. Open 2003 Vintage Y2K Polo Shirt Men's Size XL Navy"))
      .toBe("Vintage Y2K Ashworth Olympia Fields U.S. Open 2003 Polo Shirt Men's Size XL Navy");
    expect(eraFirst("Nike 1980s Windbreaker Jacket")).toBe("1980s Nike Windbreaker Jacket");
    expect(eraFirst("Nike 80s Vintage Windbreaker")).toBe("Vintage 80s Nike Windbreaker");
  });
  it("same length, never adds an era, leaves plain years in the print", () => {
    const t = "Premier Sportswear New Orleans Mardi Gras '93 Vintage 90s T-Shirt Size 2XL";
    const out = eraFirst(t);
    expect(out).toBe("Vintage 90s Premier Sportswear New Orleans Mardi Gras '93 T-Shirt Size 2XL");
    expect(out.length).toBe(t.length);
    expect(eraFirst("Tesla Crewneck Pullover Sweatshirt Men's Small Navy")).toBe("Tesla Crewneck Pullover Sweatshirt Men's Small Navy");
    expect(eraFirst("Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt")).toBe("Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt");
  });
  it("leaves looks that aren't an age, sizes and brand names alone", () => {
    expect(eraFirst("Levi's Vintage Wash Denim Jacket")).toBe("Levi's Vintage Wash Denim Jacket");
    expect(eraFirst("Retro Vintage Style Graphic Tee")).toBe("Retro Vintage Style Graphic Tee");
    expect(eraFirst("Brooks Brothers Blazer Size 40s Navy")).toBe("Brooks Brothers Blazer Size 40s Navy");
    expect(eraFirst("Levi's Vintage Clothing 501 Jeans 1950s", "Levi's Vintage Clothing")).toBe("1950s Levi's Vintage Clothing 501 Jeans");
  });
  it("brand comes right after the era in the AI's own title", () => {
    expect(brandFirst("Detroit Jacket Carhartt Vintage 90s Brown", "Carhartt")).toBe("Vintage 90s Carhartt Detroit Jacket Brown");
  });
  it("subject-led titles start with the era too", () => {
    const t = seoTitle({ Brand: ["Harley-Davidson"], Type: ["T-Shirt"], Size: ["XL"], Department: ["Men"] }, { vintage: true, era: "2000s", subject: "Ft. Lauderdale" });
    expect(t.startsWith("Vintage 2000s Harley-Davidson Ft. Lauderdale")).toBe(true);
    expect(t.length).toBeLessThanOrEqual(80);
  });
});
