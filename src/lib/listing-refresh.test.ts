// Refresh listing (pure): titles/descriptions with today's rules on Sel's real
// Dec 1 items, the per-field plan helpers, request checks and which fields go
// to eBay.
import { describe, it, expect } from "vitest";
import {
  checkChanges, composeDraft, defaultTicks, draftPatch, fillMeasurements, isEbayRateLimit, looksPrinted, nothingToSend, pickChanges,
  refreshCandidates, refreshDescription, refreshListing, refreshReadImages, refreshTitle, reviseFields, sameHtml, specificsDiff,
  summarizeChanges, TITLE_QUALITY_LIVE_AT, parsePrintRead, type BuiltParts, type PlanChange,
} from "@/lib/listing-refresh";
import { buildDescriptionHtml, listingDescriptionHtml } from "@/lib/item-specifics";
import { finalizeListingDescription } from "@/lib/store-intro";
import { ebayTitleLength } from "@/lib/title-length";

// SKU 1750 / 1749 / 1748 as saved on Dec 1 (live DB, read-only).
const dmb = {
  title: "Dave Matthew’s band  Stand up 2005 Tee Music Sz M", brand: "Fruit of the Loom", item_type: "T-Shirt", size: "M", color: "Multicolor", pattern: "Graphic Print", theme: "Music",
  item_specifics: { aspects: { Fit: ["Regular"], Size: ["M"], Type: ["T-Shirt"], Brand: ["Fruit of the Loom"], Color: ["Multicolor"], Style: ["Graphic Tee"], Theme: ["Music"], Pattern: ["Graphic Print"], Department: ["Unisex Adults"] } },
  description: 'Measurements: Pit to pit: 20" (approx.), Length: 26", Sleeve: 8".\n\nThis is a vintage Dave Matthews Band T-Shirt featuring a colorful tie-dye design and graphics from a concert in 2002. It’s a great casual piece for fans of the band or anyone who appreciates unique graphic tees.',
};
const dmbRead = { printedText: "DAVE MATTHEWS BAND / STAND UP / 2005", subject: "Dave Matthews Band Stand Up 2005", description: "Tie-dye Dave Matthews Band Stand Up 2005 T-shirt.", tieDye: true };
const mca = {
  title: "Michigan Corrections Association Tee Prison Humor  Size 2XL Black", brand: "Gildan", item_type: "T-Shirt", size: "2XL", color: "Black", pattern: "Graphic Print", theme: "Prison, Humor",
  item_specifics: { aspects: { Size: ["2XL"], Type: ["T-Shirt"], Brand: ["Gildan"], Color: ["Black"], Style: ["Graphic Tee"], Theme: ["Prison", "Humor"], Pattern: ["Graphic Print"], Department: ["Unisex Adults"] } },
  description: 'Measurements: Pit to pit: 22" (approx.), Length: 28", Sleeve: 8".\n\nThis is a graphic T-Shirt featuring the Michigan Corrections Association. It is suitable for casual wear and those who appreciate humorous-themed apparel.',
};
const lacoste = {
  title: "Vtg Lacoste Men's stripe Polo Shirt Size 9 Beige 4XL", brand: "Lacoste", item_type: "Polo", pattern: "Striped",
  item_specifics: { aspects: { Size: ["4XL"], Type: ["Polo"], Brand: ["Lacoste"], Pattern: ["Striped"], Style: ["Casual"] } },
  description: 'Measurements: Pit to pit: 23", Length: 28".\n\nThis is a classic Lacoste polo shirt in a stylish striped pattern. Perfect for casual outings or smart-casual events, it\'s a versatile addition to your wardrobe.',
};

describe("refreshTitle / refreshDescription", () => {
  it("DMB tee: printed subject first, Tie Dye, blank brand last, ≤ 80", () => {
    const r = refreshListing(dmb, dmbRead);
    expect(r.title).toBe("Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Medium Fruit of the Loom");
    expect(ebayTitleLength(r.title)).toBeLessThanOrEqual(80);
    expect(r.titleChanged).toBe(true);
  });

  it("DMB description: measurements line kept, the 2002 guess and the sales talk gone, printed year kept", () => {
    const d = refreshDescription(dmb, dmbRead, "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Medium Fruit of the Loom");
    expect(d.split("\n\n")[0]).toMatch(/^Measurements: Pit to pit: 20"/);
    expect(d).toContain("2005");
    expect(d).not.toMatch(/2002|great|fans|vintage/i);
  });

  it("without a photo read the wrong-year sentence is still dropped (never guessed)", () => {
    const d = refreshDescription(dmb, null, dmb.title);
    expect(d).not.toMatch(/2002/);
  });

  it("Gildan blank never leads: subject first, Gildan last", () => {
    const t = refreshTitle(mca, { printedText: "MICHIGAN CORRECTIONS ASSOCIATION", subject: "Michigan Corrections Association", description: "", tieDye: false }).title;
    expect(t.startsWith("Michigan Corrections Association")).toBe(true);
    expect(t.endsWith("Gildan")).toBe(true);
  });

  it("plain items (nothing printed) keep their title; no AI read is asked for", () => {
    expect(looksPrinted(lacoste)).toBe(false);
    const r = refreshListing(lacoste, null);
    expect(r.title).toBe(lacoste.title);
    expect(r.notes.join(" ")).toMatch(/nothing printed/);
    expect(r.description).not.toMatch(/stylish|perfect|wardrobe/i);
  });

  it("graphic tees ask for a read", () => {
    expect(looksPrinted(dmb)).toBe(true);
    expect(looksPrinted(mca)).toBe(true);
  });

  it("a blank brand leading a plain title moves to the end", () => {
    const r = refreshTitle({ title: "Gildan Blank Black T-Shirt Size L", brand: "Gildan", item_type: "T-Shirt" }, null);
    expect(r.title).toBe("Blank Black T-Shirt Size L Gildan");
  });

  it("eBay-app imports: only the subject is put first (their own wording kept), description HTML untouched", () => {
    const imp = { title: "Vtg 1991 Wrigley Field Chicago Cubs T Shirt Fruit of the Loom Single Stitch M", imported_from_ebay_at: "2026-12-01T17:46:53Z", item_specifics: { aspects: { Team: ["Chicago Cubs"] } }, description: "<p>Welcome to our store :)!</p><p>Item Condition: Used.</p>" };
    const r = refreshListing(imp, { printedText: "WRIGLEY FIELD / CHICAGO CUBS / 1991", subject: "Wrigley Field Chicago Cubs 1991", description: "", tieDye: false });
    expect(r.title).toBe(imp.title); // "Wrigley Field" already in it
    expect(r.description).toBe(imp.description);
  });

  it("parsePrintRead accepts the JSON answer and ignores junk", () => {
    expect(parsePrintRead({ printedText: "X", subject: "Y", description: "Z", tieDye: "true" })).toMatchObject({ tieDye: true });
    expect(parsePrintRead({})).toBeNull();
    expect(parsePrintRead("nope")).toBeNull();
  });

  it("photo read: 2 low-detail photos for the print, sharper extra ones only when measurements are missing", () => {
    const urls = ["/api/photos/u/1.jpg", "/api/photos/u/2.jpg", "https://x/3.jpg", "javascript:alert(1)", "https://x/5.jpg"];
    expect(refreshReadImages(urls, false)).toEqual([{ url: urls[0], detail: "low" }, { url: urls[1], detail: "low" }]);
    expect(refreshReadImages(urls, true).map((i) => i.detail)).toEqual(["low", "low", "high", "high"]);
  });
});

describe("store intro stays idempotent through a refresh", () => {
  const intro = "Welcome to our store :)!\nSee photos for details and measurements.";
  const prefs = { storeIntro: intro, measurementsSeePhotos: false };
  it("Listflow layout: once, and the same HTML when refreshed again", () => {
    const body = listingDescriptionHtml({ title: "T", description: refreshDescription(dmb, dmbRead, "Dave Matthews Band Stand Up 2005") }, { Brand: ["Fruit of the Loom"] }, [], null, null, intro);
    const once = finalizeListingDescription(body, prefs);
    const twice = finalizeListingDescription(once, prefs);
    expect(twice).toBe(once);
    expect(once.split("Welcome to our store").length - 1).toBe(1);
    expect(once).not.toMatch(/SKU|<h2/);
  });
  it("eBay-made HTML that already has the intro text isn't given a second copy", () => {
    const ebayHtml = "<p>Welcome to our store :)!</p><p>See photos for details and measurements.</p><p>Item Condition: Used.</p>";
    const out = finalizeListingDescription(ebayHtml, prefs);
    expect(out.split("Welcome to our store").length - 1).toBe(1);
    expect(finalizeListingDescription(out, prefs)).toBe(out);
  });
  it("buildDescriptionHtml has no title heading and no SKU line", () => {
    const html = buildDescriptionHtml({ title: "X", summary: "A tee.", details: [], measurements: [], sku: "1750" });
    expect(html).not.toMatch(/1750|<h2/);
  });
});

describe("plan helpers", () => {
  it("specificsDiff lists added, changed and removed specifics", () => {
    const d = specificsDiff({ Size: ["M"], Season: ["Summer"] }, { Size: ["Medium"], Department: ["Men"] });
    expect(d).toEqual(["+ Department: Men", "Size: M → Medium", "− Season: Summer"]);
  });
  it("measurements: only missing ones are filled, existing never overwritten", () => {
    const out = fillMeasurements([{ key: "pitToPit", inches: 20, approx: false }], [{ key: "pitToPit", inches: 30, approx: false }, { key: "sleeve", inches: 8, approx: false }]);
    expect(out).toEqual([{ key: "pitToPit", inches: 20, approx: false }, { key: "sleeve", inches: 8, approx: false }]);
  });
  const changes: PlanChange[] = [
    { key: "price", label: "", short: "price", before: "", after: "", defaultOn: false },
    { key: "specifics", label: "", short: "4 specifics", before: "", after: "", defaultOn: true },
    { key: "title", label: "", short: "title", before: "", after: "", defaultOn: true },
    { key: "package", label: "", short: "weight", before: "", after: "", defaultOn: true },
    { key: "category", label: "", short: "category", before: "", after: "", defaultOn: false },
    { key: "description", label: "", short: "description", before: "", after: "", defaultOn: true },
  ];
  it("price and category start unticked; everything else ticked", () => {
    expect([...defaultTicks(changes)].sort()).toEqual(["description", "package", "specifics", "title"]);
  });
  it("bulk summary reads like 'Title, description, 4 specifics, weight'", () => {
    expect(summarizeChanges(changes, defaultTicks(changes))).toBe("Title, description, 4 specifics, weight");
    expect(summarizeChanges([], new Set())).toBe("Already up to date");
  });
  it("pickChanges keeps only ticked values", () => {
    expect(pickChanges({ title: "A", price: 10, description: "d" }, ["title"])).toEqual({ title: "A" });
  });
});

describe("checkChanges (never trust the browser)", () => {
  const ctx = { userId: "u1", currentPhotos: ["/api/photos/u1/a.jpg"], floor: 15, isOwnPhoto: (u: string) => u.startsWith("/api/photos/u1/") };
  it("refuses a title over 80 and an empty request", () => {
    expect(checkChanges({ title: "x".repeat(81) }, ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/81 characters/) });
    expect(checkChanges({}, ctx)).toMatchObject({ ok: false });
  });
  it("price must stay above the offer floor", () => {
    expect(checkChanges({ price: 15 }, ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/lowest offer/) });
    expect(checkChanges({ price: 19.99 }, ctx)).toMatchObject({ ok: true, changes: { price: 19.99 } });
  });
  it("photos must be this item's or the seller's own uploads; originals only map to current photos", () => {
    expect(checkChanges({ photos: { urls: ["/api/photos/someone/x.jpg"] } }, ctx)).toMatchObject({ ok: false });
    const ok = checkChanges({ photos: { urls: ["/api/photos/u1/new.jpg", "/api/photos/u1/a.jpg"], originals: { "/api/photos/u1/new.jpg": "/api/photos/u1/a.jpg", "/api/photos/u1/a.jpg": "https://evil" } } }, ctx);
    expect(ok).toMatchObject({ ok: true, changes: { photos: { originals: { "/api/photos/u1/new.jpg": "/api/photos/u1/a.jpg" } } } });
  });
  it("ids and package are validated", () => {
    expect(checkChanges({ category: { id: "abc" } }, ctx)).toMatchObject({ ok: false });
    expect(checkChanges({ storeCategory: { id: "123", name: "Tees" } }, ctx)).toMatchObject({ ok: true });
    expect(checkChanges({ package: { packageType: "MAILING_BOX" } }, ctx)).toMatchObject({ ok: false });
    expect(checkChanges({ package: { weightOz: 8, packageType: "PARCEL_OR_PADDED_ENVELOPE" } }, ctx)).toMatchObject({ ok: true });
  });
});

describe("what gets saved and sent", () => {
  const draft = { id: "d1", title: "Old", description: "old", suggested_price: 30, best_offer_floor: 20, quantity: 1, item_specifics: { categoryId: "15687", aspects: { Size: ["M"] }, measurements: [] }, photo_urls: ["a"], photo_originals: null };
  it("composeDraft/draftPatch touch only the ticked columns", () => {
    const c = { title: "New", specifics: { Size: ["Medium"] } };
    const next = composeDraft(draft, c);
    expect(next.item_specifics).toMatchObject({ categoryId: "15687", aspects: { Size: ["Medium"] } });
    expect(Object.keys(draftPatch(next, c)).sort()).toEqual(["item_specifics", "title"]);
    expect(next.suggested_price).toBe(30);
  });
  const built: BuiltParts = { title: "New T", descriptionHtml: "<div>new</div>", aspects: { Size: ["Medium"] }, conditionDescription: "Good pre-owned condition.", package: { weightOz: 8, lengthIn: 10, widthIn: 8, heightIn: 1 }, pictureUrls: ["https://p/1.jpg"], bestOffer: { enabled: true, autoDecline: 20 } };
  it("only ticked fields go to eBay; quantity and policies never; price only when ticked (with its floor)", () => {
    const f = reviseFields({ title: "New" }, built, { conditionId: 3000 });
    expect(f).toEqual({ title: "New T", descriptionHtml: "" });
    const all = reviseFields({ title: "x", description: "d", specifics: {}, condition: true, package: { weightOz: 8 }, price: 25, storeCategory: { id: "9", name: "Tees" } }, built, { conditionId: 3000 });
    expect(all).toMatchObject({ aspects: built.aspects, conditionId: 3000, conditionDescription: built.conditionDescription, package: built.package, price: 25, bestOffer: built.bestOffer, storeCategoryId: "9" });
    expect(all).not.toHaveProperty("quantity");
    expect(all).not.toHaveProperty("policies");
    expect(all).not.toHaveProperty("pictureUrls");
  });
  it("condition text needs a used condition id (new items have none)", () => {
    expect(reviseFields({ condition: true }, built, { conditionId: 1000 })).not.toHaveProperty("conditionDescription");
  });
  it("measurements re-send the description (that's where they show)", () => {
    expect(reviseFields({ measurements: [] }, built, { conditionId: null }).descriptionHtml).toBe("<div>new</div>");
  });
  it("a retry that would change nothing doesn't call eBay", () => {
    const f = reviseFields({ title: "x", description: "d" }, built, { conditionId: null });
    expect(nothingToSend(f, { title: "New T", descriptionHtml: "<div>new</div>\n" })).toBe(true);
    expect(nothingToSend(f, { title: "Old", descriptionHtml: "<div>new</div>" })).toBe(false);
    expect(nothingToSend({ ...f, package: built.package }, { title: "New T", descriptionHtml: "<div>new</div>" })).toBe(false);
  });
  it("sameHtml ignores whitespace eBay adds", () => {
    expect(sameHtml("<p>a</p>\n<p>b</p>", "<p>a</p><p>b</p>")).toBe(true);
  });
  it("eBay's call limit counts as a rate limit", () => {
    expect(isEbayRateLimit([{ code: "518", short: "Call usage limit has been reached." }])).toBe(true);
    expect(isEbayRateLimit([{ code: "21916250", short: "Invalid category" }])).toBe(false);
  });
});

describe("refreshCandidates (bulk list)", () => {
  const rows = [
    { id: "1750", custom_sku: "1750", title: "DMB", thumbnail_url: null, ebay_listing_id: "168898531420", ebay_listed_at: "2026-12-01T17:55:19Z", imported_from_ebay_at: null, sold_at: null },
    { id: "new", custom_sku: "1751", title: "After deploy", thumbnail_url: null, ebay_listing_id: "1", ebay_listed_at: "2026-12-02T05:00:00Z", imported_from_ebay_at: null, sold_at: null },
    { id: "1176", custom_sku: "1176", title: "Cubs", thumbnail_url: null, ebay_listing_id: "168896761639", ebay_listed_at: "2026-11-30T22:56:38Z", imported_from_ebay_at: "2026-12-01T17:46:53Z", sold_at: null },
    { id: "sold", custom_sku: "9", title: "Sold", thumbnail_url: null, ebay_listing_id: "2", ebay_listed_at: "2026-11-20T00:00:00Z", imported_from_ebay_at: null, sold_at: "2026-11-29T00:00:00Z" },
  ];
  it("default: Listflow-made, listed before the new rules, not sold; imports left out", () => {
    expect(refreshCandidates(rows, { before: TITLE_QUALITY_LIVE_AT, includeImported: false }).map((c) => c.id)).toEqual(["1750"]);
  });
  it("imports only when asked, and never pre-selected", () => {
    const c = refreshCandidates(rows, { before: TITLE_QUALITY_LIVE_AT, includeImported: true });
    expect(c.map((x) => [x.id, x.selectedByDefault])).toEqual([["1750", true], ["1176", false]]);
  });
  it("the default cutoff is the first production deploy with the new rules", () => {
    expect(TITLE_QUALITY_LIVE_AT).toBe("2026-12-02T04:03:28.000Z");
  });
});
