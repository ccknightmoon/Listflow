// Fix list for live items missing a brand or size (review round 3, upgrade 2):
// what counts as missing, the tag read, the list order, and that only
// Brand/Size change on eBay when that's all the seller ticked.
import { describe, it, expect } from "vitest";
import {
  checkChanges, composeDraft, draftPatch, fixCandidates, fixNeeds, parseTagRead, reviseFields, type BuiltParts, type FixRow,
} from "@/lib/listing-refresh";

const row = (o: Partial<FixRow>): FixRow => ({
  id: "x", custom_sku: null, title: "T", thumbnail_url: null, ebay_listing_id: "1", ebay_listed_at: "2026-10-01T00:00:00Z",
  imported_from_ebay_at: "2026-12-01T00:00:00Z", sold_at: null, brand: "Nike", size: "L", item_specifics: null, suggested_price: 20, ...o,
});

describe("what counts as missing", () => {
  it("blank or Unbranded brand, blank size; saved eBay specifics count", () => {
    expect(fixNeeds({ brand: "Unbranded", size: "M" })).toEqual({ brand: true, size: false });
    expect(fixNeeds({ brand: "", size: "" })).toEqual({ brand: true, size: true });
    expect(fixNeeds({ brand: null, size: null, item_specifics: { aspects: { Brand: ["Levi's"], Size: ["32"] } } })).toEqual({ brand: false, size: false });
    expect(fixNeeds({ brand: "Carhartt", size: "XL" })).toEqual({ brand: false, size: false });
  });
});

describe("tag read", () => {
  it("keeps real values only", () => {
    expect(parseTagRead({ tagBrand: " Carhartt ", tagSize: "XL" })).toEqual({ brand: "Carhartt", size: "XL" });
    expect(parseTagRead({ tagBrand: "Unbranded", tagSize: "unknown" })).toEqual({});
    expect(parseTagRead({ tagBrand: "", tagSize: "" })).toEqual({});
    expect(parseTagRead(null)).toEqual({});
  });
});

describe("fix list order", () => {
  it("only items missing something; most valuable first, then oldest; all pre-checked", () => {
    const list = fixCandidates([
      row({ id: "ok" }),
      row({ id: "cheap", brand: "Unbranded", suggested_price: 12 }),
      row({ id: "old", size: "", suggested_price: 40, ebay_listed_at: "2026-01-01T00:00:00Z" }),
      row({ id: "new", size: "", suggested_price: 40, ebay_listed_at: "2026-11-01T00:00:00Z" }),
      row({ id: "sold", brand: "", sold_at: "2026-12-01T00:00:00Z" }),
    ]);
    expect(list.map((c) => c.id)).toEqual(["old", "new", "cheap"]);
    expect(list[0]).toMatchObject({ missing: ["size"], price: 40, selectedByDefault: true });
    expect(list[2].missing).toEqual(["brand"]);
  });
});

describe("saving and sending brand/size", () => {
  const draft = { id: "d", brand: "Unbranded", size: "", item_specifics: { categoryId: "1", aspects: { Brand: ["Unbranded"], Color: ["Blue"] } } };
  it("checks the request", () => {
    const ctx = { userId: "u", currentPhotos: [], floor: null, isOwnPhoto: () => false };
    expect(checkChanges({ brandSize: { brand: "Nike", size: "L" } }, ctx)).toEqual({ ok: true, changes: { brandSize: { brand: "Nike", size: "L" } } });
    expect(checkChanges({ brandSize: { brand: "Unbranded" } }, ctx).ok).toBe(false);
  });
  it("saves the item's own brand/size and drops the stale saved Brand", () => {
    const c = { brandSize: { brand: "Nike", size: "L" } };
    const next = composeDraft(draft, c);
    expect(next).toMatchObject({ brand: "Nike", size: "L", item_specifics: { categoryId: "1", aspects: { Color: ["Blue"] } } });
    expect((next.item_specifics as { aspects: Record<string, unknown> }).aspects).not.toHaveProperty("Brand");
    expect(Object.keys(draftPatch(next, c)).sort()).toEqual(["brand", "item_specifics", "size"]);
  });
  it("brand/size alone sends eBay's current specifics with only Brand/Size replaced", () => {
    const built: BuiltParts = { title: "t", descriptionHtml: "", aspects: { Brand: ["Nike"], Size: ["L"], Color: ["Navy"] }, conditionDescription: null, package: null, pictureUrls: [] };
    const f = reviseFields({ brandSize: { brand: "Nike", size: "L" } }, built, { conditionId: 3000, specifics: { Brand: ["Unbranded"], Color: ["Blue"], Style: ["Polo"] } });
    expect(f.aspects).toEqual({ Brand: ["Nike"], Size: ["L"], Color: ["Blue"], Style: ["Polo"] });
    expect(f.title).toBe("");
    expect(f.descriptionHtml).toBe("");
  });
});
