import { describe, expect, it } from "vitest";
import { alreadyThere, applySet, brandSpelling, buildFix, decide, findProblems, fixLines, movedOn, needsPhotos, plainRefusal, swapTitleSize, tagBrand, titleKids, titleSize, valuesOf, type CleanItem, type Draftish, type Look, type TagRead } from "./listing-cleanup";
import type { AspectDef } from "./item-specifics";

const ROOT = "Clothing, Shoes & Accessories";
// As the eBay app's imports carry them, ":" between the levels.
const P = {
  tees: ["15687", `${ROOT}:Men:Men's Clothing:Shirts:T-Shirts`], sweaters: ["11484", `${ROOT}:Men:Men's Clothing:Sweaters`],
  tops: ["53159", `${ROOT}:Women:Women's Clothing:Tops`], coats: ["57988", `${ROOT}:Men:Men's Clothing:Coats, Jackets & Vests`],
  boysTops: ["260966", `${ROOT}:Kids:Boys:Boys' Clothing (Sizes 4 & Up):Tops, Shirts & T-Shirts`], pants: ["57989", `${ROOT}:Men:Men's Clothing:Pants`],
  shoes: ["15709", `${ROOT}:Men:Men's Shoes:Athletic Shoes`],
} as const;
const item = (title: string, cat: keyof typeof P, a: { brand?: string; size?: string; dept?: string } = {}): CleanItem => ({
  title, categoryId: P[cat][0], categoryPath: P[cat][1],
  aspects: { ...(a.brand ? { Brand: [a.brand] } : {}), ...(a.size ? { Size: [a.size] } : {}), ...(a.dept ? { Department: [a.dept] } : {}), Material: ["Cotton"] },
});
const read = (r: Partial<TagRead>): TagRead => ({ brand: "", size: "", sizeLine: "", tagText: "", clear: true, madeFor: "", seen: true, material: "", ...r });
const def = (name: string, values: string[] = [], o: Partial<AspectDef> = {}): AspectDef => ({ name, required: false, recommended: false, mode: "FREE_TEXT", multi: false, values, ...o });
const sel = (name: string, values: string[], required = false) => def(name, values, { mode: "SELECTION_ONLY", required });
const d = (x: Draftish | Look | null) => x as Draftish;

describe("what's wrong (real titles)", () => {
  it.each([
    ["Carhartt Graphic Sleeve Pullover Hoodie Cream Off White Sweatshirt Youth Medium", "sweaters", "M", "kids"],
    ["Vintage Mecca M3 T Shirt White Red Embroidered Hip Hop Streetwear Y2K Youth XL", "tees", "XL", "kids"],
    ["Vintage Polo Ralph Lauren Shirt Boys L Gray Short Sleeve V Neck Ringer Pony", "tees", "L", "kids"],
    ["Juicy Couture Velour Full Zip Hoodie Hot Pink Crown Graphic Girls Size 12", "tops", "XS", "kids"],
    ["Nike Air Jordan 12 Retro GG Vivid Pink White Valentines Day 510815-109 sz 6.5y", "shoes", "", "kids"],
    ["Vintage 2000 Harley Davidson Shirt XL Ukes Kenosha WI Pride of Wisconsin Black", "tees", "L", "size"],
    ["The North Face Women's Quilted Insulated Jacket Size Medium Reversible", "coats", "M", "who"],
    ["Champion Reverse Weave Minnesota Hoodie Black Drawstring Fleece Pullover Medium", "sweaters", "M", "kind"],
  ] as const)("%s", (t, c, size, kind) => expect(findProblems(item(t, c, { brand: "Nike", size }))[0]).toBe(kind));

  it.each([
    ["Vintage 90s Beastie Boys Tour T Shirt XL Black", "tees", "XL"],
    ["Boyz II Men 1995 Tour Shirt Large", "tees", "L"],
    ["Vintage 90s Gianfranco Ferre T-Shirt Men's Size L/XL Faded Black Essential Rare", "tees", "L"],
    ["Notorious Big L Harlem Rap Tee XL", "tees", "XL"],
    ["Vintage Champion Cable Knit Sweatshirt Sweater Large", "sweaters", "L"],
    ["Nike Tee Tagged M Fits L", "tees", "M"],
    ["Nike Swoosh Tee Youth Large", "boysTops", "L"],
  ] as const)("leaves alone: %s", (t, c, size) => expect(findProblems(item(t, c, { brand: "Nike", size }))).toEqual([]));

  it("brand and size that nobody filled in, unless the item has no tag", () => {
    const i = item("Vintage 90s Bear Graphic Tee", "tees", { brand: "Unbranded" });
    expect(findProblems(i)).toEqual(["brand", "noSize"]);
    expect(findProblems({ ...i, noTag: true })).toEqual([]);
  });
  it("reads photos only when the title can't settle it", () => {
    expect(needsPhotos(["kind"], "Champion Hoodie L")).toBe(false);
    expect(needsPhotos(["kind"], "IZOD Windbreaker Jacket L")).toBe(true);
    expect(needsPhotos(["kind", "brand"], "Champion Hoodie L")).toBe(true);
  });
});

describe("title sizes", () => {
  it("finds the last one, never a range or a name", () => {
    expect(titleSize("Nike Tee Men's XL")?.size).toBe("XL");
    expect(titleSize("M & M Racing Tee")).toBeNull();
    expect(titleSize("Ferre Tee L/XL")).toBeNull();
    expect(swapTitleSize("Harley Tee XL Black", "L")).toBe("Harley Tee L Black");
  });
  it("a child's size needs a size next to the word", () => {
    expect(titleKids("St. Gen's Trekkie Tee Youth L 14-16")).toMatchObject({ size: "L" });
    expect(titleKids("Kids Are My Business Tee L")).toBe("loose");
    expect(titleKids("Youth Group Leader Shirt Men's L")).toBeNull();
  });
});

describe("the suggestion", () => {
  it("a child's size: kids' category, sure when title and eBay's own mark agree", () => {
    const x = d(decide(item("Vintage Mecca M3 T Shirt White Hip Hop Y2K Youth XL", "tees", { brand: "Mecca", size: "XL", dept: "Teens" }), null));
    expect(x).toMatchObject({ kind: "kids", sure: true, category: { id: "260966" }, department: "Boys", size: "XL" });
    expect(x.title).toBeUndefined();
  });
  it("the tag makes it a child's item even when the title doesn't say so", () => {
    const x = d(decide(item("SpongeBob Graphic Tee Yellow M", "tees", { brand: "Unbranded", size: "M" }), read({ brand: "Gildan", size: "M", sizeLine: "YOUTH M (10-12)" })));
    expect(x).toMatchObject({ kind: "kids", sure: true, brand: "Gildan" });
    expect(x.title).toMatch(/Youth/);
  });
  it("sold as a man's size on purpose is never ticked", () => {
    expect(d(decide(item("Nike Tee Men's M Blue", "tees", { brand: "Nike", size: "L" }), read({ size: "XL", sizeLine: "YOUTH XL" }))).sure).toBe(false);
  });
  it("an ADULT tag ends it", () => {
    expect(decide(item("Kids Are My Business T Shirt L", "tees", { brand: "Screen Stars", size: "L" }), read({ size: "L", sizeLine: "ADULT L" }))).toBeNull();
    expect(decide(item("Kids Are My Business T Shirt L", "tees", { brand: "Screen Stars", size: "L" }), read({ size: "L", sizeLine: "L" }))).toBeNull();
  });
  it("title and eBay size: the tag decides, and no tag means a person does", () => {
    const i = item("Vintage Harley Davidson Shirt XL Kenosha", "tees", { brand: "Harley-Davidson", size: "L" });
    expect(d(decide(i, read({ size: "XL", sizeLine: "XL" })))).toMatchObject({ sure: true, size: "XL" });
    expect(d(decide(i, read({ size: "L", sizeLine: "L" })))).toMatchObject({ sure: true, title: "Vintage Harley Davidson Shirt L Kenosha" });
    expect(d(decide(i, read({ size: "M", sizeLine: "M" }))).sure).toBe(false);
    expect(decide(i, null)).toHaveProperty("look");
    // A faded tag whose clues disagree is not an answer.
    expect(decide(i, read({ size: "XL", sizeLine: "XL (34-36)" }))).toHaveProperty("look");
  });
  it("men's / women's: unticked unless the photos agree", () => {
    const i = item("The North Face Women's Quilted Insulated Jacket Size Medium", "coats", { brand: "The North Face", size: "M" });
    expect(d(decide(i, read({ madeFor: "women" })))).toMatchObject({ sure: true, category: { id: "63862" }, department: "Women" });
    expect(d(decide(i, read({ madeFor: "" }))).sure).toBe(false);
    expect(d(decide(i, read({ madeFor: "men" }))).notes.join(" ")).toMatch(/look men's/);
    expect(d(decide(item("Calvin Klein Denim Button Dress Women's Small", "coats", { brand: "Calvin Klein", size: "S" }), null)).category).toEqual({ search: "Women" });
  });
  it("brand: readable and ordinary is ticked; hard to read or often faked isn't", () => {
    const i = item("Vintage 90s Bear Graphic Tee Large", "tees", { brand: "Unbranded", size: "L" });
    expect(d(decide(i, read({ brand: "Hanes" })))).toMatchObject({ kind: "brand", sure: true, brand: "Hanes" });
    expect(d(decide(i, read({ brand: "Hanes", clear: false }))).sure).toBe(false);
    const risky = d(decide(i, read({ brand: "Gucci" })));
    expect(risky.sure).toBe(false);
    expect(risky.notes[0]).toMatch(/genuine/);
    expect(decide(i, read({ seen: false, brand: "" }))).toBeNull();
  });
  it("never takes a size label or a care line as the brand", () => {
    for (const b of ["XXL", "Made in USA", "RN 12345", "Unbranded", "100% Cotton", ""]) expect(tagBrand(read({ brand: b }))).toBe("");
    expect(tagBrand(read({ brand: "Hanes®" }))).toBe("Hanes");
  });
  it("a doubtful part never rides along with a certain one", () => {
    const x = d(decide(item("Nike Women Sweatshirt Large Pony", "tees", { brand: "Unbranded", size: "L" }), read({ brand: "Nike", madeFor: "men" })));
    expect(x).toMatchObject({ kind: "brand", sure: true });
    expect(x.category).toBeUndefined();
    expect(x.notes.join(" ")).toMatch(/check/i);
  });
});

describe("the exact fields", () => {
  const sizes = ["S", "M", "L", "XL", "2XL"];
  const tee = [def("Brand", ["Gildan", "GILDAN", "Hanes"]), sel("Size", sizes, true), sel("Department", ["Men", "Unisex Adults"], true)];
  const i = item("Vintage Bear Tee", "tees", { brand: "Unbranded", size: "L", dept: "Men" });
  const ds = (o: Partial<Draftish>): Draftish => ({ kind: "brand", sure: true, notes: [], ...o });

  it("only what changes, in eBay's spelling, and the rest stays as it is", () => {
    const r = buildFix(i, ds({ brand: "GILDAN" }), null, [def("Brand", ["Gildan", "Hanes"])]);
    expect(r).toEqual({ fix: { set: { Brand: ["Gildan"] } } });
    expect(applySet(i.aspects, { Brand: ["Gildan"] })).toEqual({ Size: ["L"], Department: ["Men"], Material: ["Cotton"], Brand: ["Gildan"] });
    expect(brandSpelling("JERZEES", undefined)).toBe("Jerzees");
    expect(brandSpelling("NFL", undefined)).toBe("NFL");
  });
  it("a size eBay doesn't have is left to the seller", () => {
    expect(buildFix(i, ds({ kind: "size", size: "42R-XX" }), null, tee)).toHaveProperty("look");
    expect(buildFix(i, ds({ kind: "noSize", size: "Large" }), null, tee)).toEqual({ look: "Nothing to change was found." });
  });
  it("a new category: bad values come off, required ones must be known", () => {
    const boys = { id: "260966", path: `${ROOT} > Kids > Boys > Boys' Clothing (Sizes 4 & Up) > Tops, Shirts & T-Shirts` };
    const defs = [sel("Size", sizes, true), sel("Department", ["Boys", "Unisex Kids"], true), sel("Size Type", ["Regular"], false), def("Brand")];
    const r = buildFix({ ...i, aspects: { ...i.aspects, "Size Type": ["Big & Tall"] } }, ds({ kind: "kids", department: "Boys", size: "Medium" }), boys, defs);
    expect(r).toEqual({ fix: { category: boys, set: { Size: ["M"], Department: ["Boys"], "Size Type": null } } });
    const coat = { id: "57988", path: "x > Coats, Jackets & Vests" };
    const need = [...tee, def("Outer Shell Material", ["Nylon", "Cotton"], { required: true })];
    // The old "Cotton" the eBay app put on everything is never copied over.
    expect(buildFix(i, ds({ kind: "kind" }), coat, need)).toEqual({ look: expect.stringContaining("Outer Shell Material") });
    expect(buildFix(i, ds({ kind: "kind", material: "nylon" }), coat, need)).toMatchObject({ fix: { set: { "Outer Shell Material": ["Nylon"] } } });
  });
  it("a title over 80 characters is never sent", () => {
    expect(buildFix(i, ds({ title: "x".repeat(81) }), null, tee)).toHaveProperty("look");
  });

  const fix = { title: "New", set: { Brand: ["Gildan"] } };
  it("knows what was there, what changed since, and when it's done", () => {
    const before = valuesOf(i, fix);
    expect(before).toEqual({ title: "Vintage Bear Tee", set: { Brand: ["Unbranded"] } });
    expect(movedOn(i, before, fix)).toEqual([]);
    expect(movedOn({ ...i, title: "Edited" }, before, fix)).toEqual(["title"]);
    expect(alreadyThere({ ...i, title: "New", aspects: { Brand: ["Gildan"] } }, fix)).toBe(true);
    expect(fixLines(fix, before)).toEqual([{ field: "Brand", from: "Unbranded", to: "Gildan" }, { field: "Title", from: "Vintage Bear Tee", to: "New" }]);
  });
  it("says an open offer in plain words", () => {
    expect(plainRefusal("You cannot revise: a Best Offer is pending")).toMatch(/open offer/);
  });
});
