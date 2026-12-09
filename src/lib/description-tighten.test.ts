import { describe, it, expect } from "vitest";
import { tightenSummary, dropRepeats, topics, sentences } from "./description-tighten";
import { listingDescriptionHtml, measurementsFrom, measurementsFromDescription, stripBuyerHiddenParts } from "./item-specifics";
import { finalizeListingDescription, footerIncluded } from "./store-intro";
import { enrichVisionResult } from "./listing-enrich";

// Sel's live settings (read-only, Dec 1, 2026) and the SKU 1750 Dave Matthews Band tee as posted.
const INTRO = "Welcome to our store :)!\nExplore unique second-hand treasures with detailed photos!\nEach order is carefully packed and shipped fast for quick delivery.\nQuestions? Contact support anytime; help is ready!\nShop quality pre-owned items, including vintage and collectible finds.\nDon't miss other great deals!\nGrab yours now and return for more!\n\nItem Condition: Just as seen in the pictures!\nSee photos for details and measurements for accurate fit.";
const NOTES = "Ships within 1 business day, carefully packed.\nAll items are pre-owned, unique, and sold as-is. Please review all photos and measurements before purchasing.\nNo returns. If an item arrives significantly not as described, message me and I'll make it right.\nMeasurements are taken flat and are approximate.";
const DRAFT = {
  title: "Dave Matthew’s band  Stand up 2005 Tee Music Sz M",
  description: "Measurements: Pit to pit: 20\" (approx.), Length: 26\", Sleeve: 8\".\n\nThis is a vintage Dave Matthews Band T-Shirt featuring a colorful tie-dye design and graphics from a concert in 2002. It’s a great casual piece for fans of the band or anyone who appreciates unique graphic tees.",
  condition: "Good - minor flaws",
  flaws: "small stain near bottom hem with distressing; light fading",
  custom_sku: "1750",
};
const ASPECTS = { Brand: ["Fruit of the Loom"], Size: ["M"], Department: ["Unisex Adults"], Type: ["T-Shirt"], Color: ["Multicolor"], Style: ["Graphic Tee"], Theme: ["Music"] };
const MS = measurementsFromDescription(DRAFT.description);
const text = (html: string) => html.replace(/<br>/g, "\n").replace(/<\/(p|h3|li|div)>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function sku1750(opts: { footer?: string | null; intro?: string | null } = {}) {
  const footer = opts.footer === undefined ? NOTES : opts.footer;
  const intro = opts.intro === undefined ? INTRO : opts.intro;
  const body = listingDescriptionHtml(DRAFT, ASPECTS, MS, footer, null, intro);
  return finalizeListingDescription(body, { storeIntro: intro, measurementsSeePhotos: false });
}

describe("SKU 1750 (Dave Matthews Band tee) as it would post now", () => {
  const html = sku1750();
  const t = text(html);
  it("no heading repeating the title, no SKU line", () => {
    expect(html).not.toMatch(/<h2/);
    expect(t).not.toContain("Stand up 2005 Tee Music Sz M");
    expect(t).not.toMatch(/SKU/);
    expect(t).not.toContain("1750");
  });
  it("the wrong '2002 concert / vintage / great piece for fans' summary is gone", () => {
    expect(t).not.toContain("2002");
    expect(t).not.toMatch(/vintage Dave|great casual piece|fans of the band/);
  });
  it("Details: only useful facts (no Type, no 'Multicolor')", () => {
    expect(t).toContain("Brand: Fruit of the Loom");
    expect(t).toContain("Size: M");
    expect(t).toContain("Department: Unisex Adults");
    expect(t).not.toContain("Type: T-Shirt");
    expect(t).not.toContain("Multicolor");
  });
  it("measurements: the notes already say 'flat and approximate', so plain header and no (approx.) per line", () => {
    expect(t).toMatch(/\nMeasurements\n/);
    expect(t).not.toContain("(approx.)");
    expect(t).toContain('Pit to pit: 20"');
  });
  it("condition: short, and no 'please see all photos' (the intro says it)", () => {
    expect(t).toContain("Good pre-owned condition. Flaws: small stain near bottom hem with distressing; light fading.");
    expect(t).not.toMatch(/please see all photos/i);
  });
  it("notes keep only what the intro doesn't already say", () => {
    expect(t).toContain("Ships within 1 business day, carefully packed."); // concrete: 1 business day
    expect(t).toContain("All items are pre-owned, unique, and sold as-is."); // "as-is" is new
    expect(t).not.toContain("Please review all photos and measurements before purchasing."); // intro: "See photos for details and measurements"
    expect(t).toContain("No returns.");
    expect(t).toContain("Measurements are taken flat and are approximate.");
  });
  it("nothing is said twice", () => {
    const all = sentences(t).map((s) => s.toLowerCase());
    expect(new Set(all).size).toBe(all.length);
    expect((t.match(/see photos|review all photos/gi) ?? []).length).toBe(1);
  });
  it("item details first, welcome text at the bottom; Update on eBay gives the same description again (idempotent)", () => {
    expect(t.startsWith("Welcome to our store :)!")).toBe(false);
    expect(t.indexOf("Welcome to our store :)!")).toBeGreaterThan(t.indexOf("Condition"));
    expect(t.indexOf("Shipping & returns")).toBeGreaterThan(t.indexOf("Condition"));
    expect(finalizeListingDescription(html, { storeIntro: INTRO, measurementsSeePhotos: false })).toBe(html);
    expect(sku1750()).toBe(html);
  });
  it("the SKU stays only in the seller-only Custom label field", () => {
    // listingDescriptionHtml never prints it; the publish path still sends draft.custom_sku as <SKU>.
    expect(listingDescriptionHtml({ ...DRAFT, custom_sku: "SKU-XYZ-9" }, ASPECTS, MS, null)).not.toContain("SKU-XYZ-9");
  });
});

describe("Shipping & returns notes box", () => {
  it("empty box = no heading at all", () => {
    expect(sku1750({ footer: "" })).not.toContain("Shipping &amp; returns");
    expect(sku1750({ footer: "   " })).not.toContain("Shipping &amp; returns");
  });
  it("'Include in listings' off → publish passes no notes (null/missing column = included as before)", () => {
    expect(footerIncluded(false)).toBe(false);
    expect(footerIncluded(null)).toBe(true);
    expect(footerIncluded(undefined)).toBe(true);
    expect(sku1750({ footer: null })).not.toContain("Shipping &amp; returns");
  });
  it("without a store intro, condition still says to check the photos once (from the notes)", () => {
    const t = text(sku1750({ intro: null }));
    expect(t).toContain("Please review all photos and measurements before purchasing.");
    expect(t).not.toMatch(/Flaws:[^\n]*Please see all photos/);
  });
  it("no intro and no notes: the header says approximate, condition asks to see photos", () => {
    const t = text(sku1750({ intro: null, footer: "" }));
    expect(t).toContain("Measurements (taken flat, approximate)");
    expect(t).toMatch(/Please see all photos\./);
  });
});

describe("summary: one short factual sentence that agrees with the print", () => {
  const ctx = { reference: "DAVE MATTHEWS BAND / STAND UP 2005", vintageEvidence: false };
  it("a year that isn't printed is dropped, not guessed", () => {
    expect(tightenSummary("Dave Matthews Band tie-dye tee with graphics from a concert in 2002.", ctx)).toBe("");
  });
  it("matching year kept; 'vintage' removed without evidence; sales talk dropped", () => {
    expect(tightenSummary("This is a vintage Dave Matthews Band Stand Up 2005 tie-dye T-shirt. Perfect for fans!", ctx)).toBe("Dave Matthews Band Stand Up 2005 tie-dye T-shirt.");
    expect(tightenSummary("A vintage Adidas windbreaker.", { reference: "", vintageEvidence: false })).toBe("An Adidas windbreaker.");
    expect(tightenSummary("Vintage 1994 Nike tee.", { reference: "© 1994", vintageEvidence: true })).toBe("Vintage 1994 Nike tee.");
  });
  it("the analysis step applies it with the printed text as the reference", async () => {
    const r = await enrichVisionResult("k", {
      itemType: "T-Shirt", printedText: "DAVE MATTHEWS BAND / STAND UP 2005", suggestedTitle: "Dave Matthews Band Stand Up 2002 Tee",
      description: "This is a vintage Dave Matthews Band T-Shirt featuring graphics from a concert in 2002. Great for fans.",
    }, null);
    expect(r.description).toBe(""); // 2002 isn't on the shirt (even though the AI's own title says it)
    const ok = await enrichVisionResult("k", { itemType: "T-Shirt", printedText: "DAVE MATTHEWS BAND / STAND UP 2005", description: "Tie-dye Dave Matthews Band Stand Up 2005 tee." }, null);
    expect(ok.description).toBe("Tie-dye Dave Matthews Band Stand Up 2005 tee.");
  });
});

describe("repeat detection", () => {
  it("topics and concrete details", () => {
    expect([...topics("See photos for details and measurements for accurate fit.")].sort()).toEqual(["measure-check", "photos"]);
    expect(dropRepeats("Please see all photos.\nShips in 2 days.", ["Item as seen in the pictures."])).toBe("Ships in 2 days.");
  });
  it("older saved layouts lose the SKU line and title heading too", () => {
    const old = '<div style="font-family:Arial,Helvetica,sans-serif"><h2 style="font-size:18px;margin:0 0 10px">Tee</h2><p style="margin:0 0 10px">x</p><p style="margin:12px 0 0;color:#888;font-size:12px">SKU 1750</p></div>';
    expect(stripBuyerHiddenParts(old)).toBe('<div style="font-family:Arial,Helvetica,sans-serif"><p style="margin:0 0 10px">x</p></div>');
    expect(listingDescriptionHtml({ description: old }, {}, measurementsFrom({}), null)).not.toContain("SKU");
  });
});
