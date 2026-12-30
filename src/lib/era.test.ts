import { describe, it, expect } from "vitest";
import { eraAspects, eraHintOf, eraOfTitle, titleWithEra } from "./era";
import { eraPriceFrom } from "./era-price";
import { eraQueries } from "./pricing-comps";
import { applyQuickFacts } from "./quick-facts";
import { draftPatchFor } from "./review-facts";
import { buildPublishAspects } from "./publish-aspects";
import type { AspectDef } from "./item-specifics";

const def = (name: string, values: string[] = [], mode = "FREE_TEXT") => ({ name, required: false, mode, values, multi: false }) as unknown as AspectDef;
const DEFS = [def("Brand"), def("Size", ["M", "L", "XL"]), def("Vintage", ["Yes", "No"], "SELECTION_ONLY"), def("Year Manufactured", ["1980-1989", "1990-1999", "2000-2009"])];

describe("era in the title", () => {
  it("reads what Sel types", () => {
    expect(eraOfTitle("Vintage 90s Harley-Davidson Tee")).toBe("90s");
    expect(eraOfTitle("Vtg 90s Pearl Jam Tee")).toBe("90s");
    expect(eraOfTitle("90s vintage Looney Tunes Tee")).toBe("90s");
    expect(eraOfTitle("Vintage 1980s Levi's Jacket")).toBe("80s");
    expect(eraOfTitle("Vintage Starter Jacket")).toBe("Vintage");
    expect(eraOfTitle("Y2K Ed Hardy Tee")).toBe("Y2K");
    expect(eraOfTitle("Vintage 2000s Nike Tee")).toBe("Y2K");
  });
  it("a look, a size, a brand or a printed year isn't an age", () => {
    for (const t of ["Gap Vintage Wash Jeans", "Reebok 90s Style Windbreaker", "Jeans Size 40s", "Mardi Gras '93 Tee", "Open 2003 Tee", ""]) expect(eraOfTitle(t)).toBe("");
    expect(eraOfTitle("Levi's Vintage Clothing 501 Jeans", "Levi's Vintage Clothing")).toBe("");
  });
  it("puts one era in front, swaps it, takes it off", () => {
    const t = titleWithEra("Looney Tunes Taz Tee Men's XL", "90s");
    expect(t).toBe("Vintage 90s Looney Tunes Taz Tee Men's XL");
    expect(titleWithEra(t, "80s")).toBe("Vintage 80s Looney Tunes Taz Tee Men's XL");
    expect(titleWithEra(t, "Y2K")).toBe("Y2K Looney Tunes Taz Tee Men's XL");
    expect(titleWithEra(t, "")).toBe("Looney Tunes Taz Tee Men's XL");
  });
  it("a full title keeps the size", () => {
    const long = "Harley-Davidson Daytona Beach Bike Week Eagle Graphic T-Shirt Black Men's Size XL";
    const t = titleWithEra(long, "90s", { size: "XL" });
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t.startsWith("Vintage 90s Harley-Davidson Daytona Beach")).toBe(true);
    expect(t.endsWith("XL")).toBe(true);
  });
  it("Y2K gets the years but isn't called vintage", () => {
    expect(eraAspects("Y2K", DEFS)).toEqual({ "Year Manufactured": ["2000-2009"] });
    expect(eraAspects("90s", DEFS)).toEqual({ Vintage: ["Yes"], "Year Manufactured": ["1990-1999"] });
  });
});

describe("one tap", () => {
  const src = { brand: "Nike", size: "L", condition: "", title: "Nike Swoosh Tee L", aspects: { Brand: ["Nike"], Size: ["L"] } };
  it("title, eBay's fields and the draft move together, and back", () => {
    const r = applyQuickFacts(src, { era: "90s" }, DEFS);
    if ("error" in r) throw new Error(r.error);
    expect(r).toMatchObject({ title: "Vintage 90s Nike Swoosh Tee L", vintage: "Yes", yearManufactured: "1990-1999", aspects: { Vintage: ["Yes"], "Year Manufactured": ["1990-1999"] } });
    expect(draftPatchFor({ title: src.title, brand: "Nike", size: "L" }, r)).toMatchObject({ title: r.title, vintage: "Yes", yearManufactured: "1990-1999" });
    const back = applyQuickFacts({ ...src, title: r.title, aspects: r.aspects }, { era: "" }, DEFS);
    if ("error" in back) throw new Error(back.error);
    expect(back.title).toBe(src.title);
    expect(back.aspects).toEqual(src.aspects);
    expect(draftPatchFor({ title: r.title, brand: "Nike", size: "L" }, back)).toMatchObject({ vintage: null, yearManufactured: null });
  });
  it("other fixes leave the era alone", () => {
    const r = applyQuickFacts(src, { size: "XL" }, DEFS);
    expect("vintage" in r).toBe(false);
    expect(applyQuickFacts(src, { era: "1850s" }, DEFS)).toHaveProperty("error");
  });
});

describe("eBay gets the era of the title", () => {
  const aspectsFor = (title: string, extra: object = {}) => buildPublishAspects({ title, brand: "Nike", size: "L", item_type: "T-Shirt", ...extra } as never, DEFS).aspects;
  it("typed by hand: Vintage and the years are filled", () => {
    expect(aspectsFor("Vintage 90s Nike Tee L")).toMatchObject({ Vintage: ["Yes"], "Year Manufactured": ["1990-1999"] });
  });
  it("the title wins over an older answer", () => {
    expect(aspectsFor("Vintage 90s Nike Tee L", { item_specifics: { aspects: { Vintage: ["Yes"], "Year Manufactured": ["1980-1989"] } } })["Year Manufactured"]).toEqual(["1990-1999"]);
  });
  it("no era in the title: nothing is claimed", () => {
    expect(aspectsFor("Nike Vintage Wash Tee L")).not.toHaveProperty("Vintage");
  });
});

describe("the AI's hunch", () => {
  it("needs an era and a clue", () => {
    expect(eraHintOf({ eraGuess: "90s", eraGuessWhy: "single  stitch, cracked print" })).toEqual({ era: "90s", why: "single stitch, cracked print" });
    expect(eraHintOf({ eraGuess: "90s", eraGuessWhy: "" })).toBeNull();
    expect(eraHintOf({ eraGuess: "old", eraGuessWhy: "faded" })).toBeNull();
    expect(eraHintOf(null)).toBeNull();
  });
});

describe("prices of the same age", () => {
  it("searches with the era first, then just Vintage", () => {
    expect(eraQueries("Vintage 90s Pearl Jam Ten Tour T-Shirt Men's Size XL")).toEqual(["Vintage 90s Pearl Jam Ten Tour", "Vintage Pearl Jam Ten Tour", "Vintage Pearl Jam Ten"]);
    expect(eraQueries("Pearl Jam Tee")).toEqual([]);
  });
  it("says nothing on thin evidence", () => {
    const s = { low: 20, typical: 40, high: 60, used: 8, confidence: "medium" as const };
    expect(eraPriceFrom(s)).toEqual({ low: 20, typical: 40, high: 60, used: 8 });
    expect(eraPriceFrom({ ...s, used: 4 })).toBeNull();
    expect(eraPriceFrom({ ...s, confidence: "low" })).toBeNull();
    expect(eraPriceFrom(null)).toBeNull();
  });
});
