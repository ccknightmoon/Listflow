import { describe, it, expect } from "vitest";
import { seoTitle, titleIssues, ensureSubjectInTitle, sizeWords } from "./seo-title";
import { isBlankBrand, titleSubject, printedSegments, titleCaseWords, titleHasSubject } from "./title-subject";
import { brandFirst, chooseTitle, visionOnlyTitle, tagEvidence } from "./listing-enrich";
import { currentConfidence } from "./ai-result";

// Sel's report (Dec 2026): tie-dye tee, big "DAVE MATTHEWS BAND / STAND UP 2005"
// graphic, Fruit of the Loom blank tag, size M. The title left out the band.
const DMB_VISION = {
  itemType: "T-Shirt",
  department: "Men",
  brand: "Fruit of the Loom",
  tag: { brand: "Fruit of the Loom", size: "M" },
  printedText: "DAVE MATTHEWS BAND / STAND UP 2005",
  subject: "",
  pattern: "Tie Dye",
  color: "Multicolor",
  size: "M",
  // what the old prompt tended to produce: tag brand first, band missing
  suggestedTitle: "Fruit of the Loom Men's Tie Dye Graphic Tee Size M Multicolor",
};
const DMB_ASPECTS = { Brand: ["Fruit of the Loom"], Type: ["T-Shirt"], Department: ["Men"], Size: ["M"], Color: ["Multicolor"], Pattern: ["Tie Dye"] };

describe("title subject (what the print says)", () => {
  it("reads the DMB print into a clean Title Case subject", () => {
    expect(printedSegments("DAVE MATTHEWS BAND / STAND UP 2005")).toEqual(["DAVE MATTHEWS BAND", "STAND UP 2005"]);
    expect(titleSubject({ printedText: DMB_VISION.printedText })).toBe("Dave Matthews Band Stand Up 2005");
  });
  it("prefers the vision step's own subject, keeps exact spelling, never a blank brand", () => {
    expect(titleSubject({ subject: "Guns N' Roses Use Your Illusion Tour 1992", printedText: "GUNS N' ROSES" })).toBe("Guns N' Roses Use Your Illusion Tour 1992");
    expect(titleSubject({ subject: "Gildan" })).toBe("");
    expect(titleSubject({ printedText: "" })).toBe("");
  });
  it("drops copyright lines, URLs and long tour-date lists", () => {
    expect(titleSubject({ printedText: "NIRVANA / © 1992 Giant Merchandising / www.nirvana.com / Seattle, Portland, Denver, Austin, Dallas" })).toBe("Nirvana");
  });
  it("falls back to a Band/Movie aspect", () => {
    expect(titleSubject({ aspects: { Band: ["Grateful Dead"] } })).toBe("Grateful Dead");
  });
  it("caps very long prints at 50 chars on a word boundary", () => {
    const s = titleSubject({ printedText: "THE INTERNATIONAL BROTHERHOOD OF ELECTRICAL WORKERS LOCAL 3 NEW YORK CITY ANNUAL PICNIC" });
    expect(s.length).toBeLessThanOrEqual(50);
    expect(s.startsWith("The International Brotherhood of Electrical")).toBe(true);
  });
  it("Title Case keeps acronyms/years and lower-cases small words", () => {
    expect(titleCaseWords("AC/DC BACK IN BLACK 1980 USA")).toBe("AC/DC Back in Black 1980 USA");
  });
  it("knows blank-tee brands", () => {
    for (const b of ["Fruit of the Loom", "GILDAN", "Hanes", "Anvil", "Delta", "Port & Company", "Jerzees", "Tultex", "Comfort Colors", "Gildan Heavy Cotton", "Hanes Beefy-T"]) expect(isBlankBrand(b), b).toBe(true);
    for (const b of ["Nike", "Carhartt", "Harley-Davidson", "Levi's", "Champion"]) expect(isBlankBrand(b), b).toBe(false);
  });
});

describe("subject-led titles", () => {
  it("the Dave Matthews Band tee", () => {
    const t = seoTitle(DMB_ASPECTS, { subject: "Dave Matthews Band Stand Up 2005", graphic: true });
    expect(t).toBe("Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Men's Medium Fruit of the Loom");
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t).not.toMatch(/Tour/); // not printed -> not claimed
    expect(t).not.toMatch(/Vintage/); // no evidence
    expect(titleIssues(t, DMB_ASPECTS, { subject: "Dave Matthews Band Stand Up 2005" })).toEqual([]);
  });
  it("'Tour' and 'Vintage' only when supported", () => {
    const t = seoTitle({ ...DMB_ASPECTS, Brand: ["Hanes"] }, { subject: titleSubject({ printedText: "PEARL JAM VS TOUR 1993" }), vintage: true, era: "90s", singleStitch: true });
    // 85 chars with "Hanes" -> the blank brand is what gets dropped
    expect(t).toBe("Pearl Jam vs Tour 1993 Vintage 90s Tie Dye Single Stitch T-Shirt Men's Medium");
  });
  it("blank brand is the first thing dropped when space is tight", () => {
    const t = seoTitle({ ...DMB_ASPECTS, Brand: ["Port & Company"], Size: ["XL"] }, { subject: "Tennessee Volunteers SEC Champions 1998 Orange Bowl" });
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t.startsWith("Tennessee Volunteers SEC Champions 1998 Orange Bowl")).toBe(true);
    expect(t).toMatch(/T-Shirt/);
    expect(t).toMatch(/Size XL/);
    expect(t).not.toMatch(/Port/);
  });
  it("a very long subject is shortened but type and size always stay", () => {
    const subject = "International Brotherhood of Electrical Workers Local";
    const t = seoTitle({ ...DMB_ASPECTS, Brand: ["Gildan"], Size: ["2XL"] }, { subject: `${subject} 3 Annual Picnic Softball Tournament` });
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t).toMatch(/^International Brotherhood/);
    expect(t).toMatch(/T-Shirt/);
    expect(t).toMatch(/Size 2XL/);
  });
  it("a real brand still leads, followed by the subject", () => {
    const t = seoTitle({ Brand: ["Harley-Davidson"], Type: ["T-Shirt"], Department: ["Men"], Size: ["L"], Color: ["Black"], "Country/Region of Manufacture": ["United States"] }, { subject: "Daytona Bike Week 1995" });
    expect(t).toBe("Harley-Davidson Daytona Bike Week 1995 T-Shirt Men's Large Black Made in USA");
  });
  it("no subject = the old brand-first title (plain tees, jackets unchanged)", () => {
    expect(seoTitle({ Brand: ["Hanes"], Type: ["T-Shirt"], Department: ["Men"], Size: ["L"], Color: ["Black"] })).toBe("Hanes Men's T-Shirt Size L Black");
  });
  it("sizeWords", () => {
    expect(sizeWords("M")).toBe("Medium");
    expect(sizeWords("XL")).toBe("Size XL");
    expect(sizeWords("32x30")).toBe("Size 32x30");
  });
});

describe("title quality check", () => {
  it("fixes an AI title that left out the subject (blank brand moved out of the way)", () => {
    const fixed = ensureSubjectInTitle(DMB_VISION.suggestedTitle, "Dave Matthews Band Stand Up 2005", "Fruit of the Loom");
    expect(fixed.startsWith("Dave Matthews Band Stand Up 2005")).toBe(true);
    expect(fixed).not.toMatch(/Fruit of the Loom/);
    expect(fixed.length).toBeLessThanOrEqual(80);
    expect(ensureSubjectInTitle("Dave Matthews Band Tee M", "Dave Matthews Band Stand Up 2005")).toBe("Dave Matthews Band Tee M");
  });
  it("the no-eBay path and the fallback chooser use it too", () => {
    expect(visionOnlyTitle(DMB_VISION)).toMatch(/^Dave Matthews Band Stand Up 2005/);
    expect(chooseTitle(DMB_VISION, DMB_ASPECTS)).toMatch(/^Dave Matthews Band/);
  });
  it("brandFirst never moves a blank brand to the front", () => {
    expect(brandFirst("Dave Matthews Band Tee Fruit of the Loom", "Fruit of the Loom")).toBe("Dave Matthews Band Tee Fruit of the Loom");
    expect(brandFirst("Vintage 90s Carhartt Jacket", "Carhartt")).toBe("Carhartt Vintage 90s Jacket");
  });
  it("evidence carries the subject; a title edited without it shows a Title tip on the card", () => {
    const ev = tagEvidence(DMB_VISION);
    expect(ev.subject).toBe("Dave Matthews Band Stand Up 2005");
    const issues = titleIssues("Fruit of the Loom Tie Dye T-Shirt Men's Medium", DMB_ASPECTS, { subject: ev.subject });
    expect(issues.some((i) => i.startsWith("Title tip:") && i.includes("Dave Matthews Band"))).toBe(true);
    const conf = currentConfidence({ suggestedTitle: "Fruit of the Loom Tie Dye T-Shirt Men's Medium", itemSpecifics: DMB_ASPECTS, evidence: { brandFromTag: true, sizeFromTag: true, subject: ev.subject } });
    expect(conf.reasons.some((r) => r.message.includes("Dave Matthews Band"))).toBe(true);
    expect(titleHasSubject("Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt", ev.subject!)).toBe(true);
  });
  it("a missing blank brand is not an issue; a missing real brand still is", () => {
    expect(titleIssues("Dave Matthews Band Tie Dye T-Shirt Men's Medium", DMB_ASPECTS)).toEqual([]);
    expect(titleIssues("Bike Week T-Shirt Large", { Brand: ["Harley-Davidson"], Size: ["L"] })).toContain("Title doesn't mention the brand (Harley-Davidson).");
  });
});
