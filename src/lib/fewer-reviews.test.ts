// Replay of the 18 items Sel's Dec 31 batch held back (32 items, "14 ready,
// 18 to fix"), as they were saved, through the rules the screen uses.
import { describe, expect, it } from "vitest";
import { readyCheck } from "./auto-list";
import { currentConfidence } from "./ai-result";
import { getListingReadiness } from "./listing-readiness";
import { harmonizeListing } from "./listing-consistency";
import { quickQuestions } from "./quick-questions";
import { suggestSkus } from "./sku-run";
import type { PriceSource } from "./price-autopilot";

interface Row { sku: string | null; title: string; brand: string; size: string; source: PriceSource; price: number; house?: number; warning?: string; issues?: string[]; tag?: "none" | "brand" }
const UNTAGGED = ["No brand tag seen, so Brand is set to Unbranded. Change it if you know the brand.", 'No size tag seen, so Size S was picked from the measurements (18" pit to pit, by your own sizes). Check it.'];
const kind = (sku: string, title: string, brand: string, size: string, extra: Partial<Row> = {}): Row => ({ sku, title, brand, size, source: "kind", price: 27.99, ...extra });
const ROWS: Row[] = [
  { sku: "1929", title: "Supreme World Class Service Oversized Lettering Long Sleeve T-Shirt Medium White", brand: "Supreme", size: "M", source: "comps", price: 149.99, warning: "eBay sellers ask about $150 for items like this, far over your usual $34.99. Check the price." },
  { sku: "1930", title: "Jet Firenze Mvsei Michelangelo's David Pop Art Sculpture T-Shirt Medium White", brand: "Jet", size: "M", source: "comps", price: 74.99, warning: "eBay sellers ask about $75 for items like this, far over your usual $26.99. Check the price." },
  kind("1931", "Vintage Y2K 2004 Nokia Sugar Bowl Oklahoma Lsu Tigers T-Shirt Size XL White", "Gildan", "XL"),
  kind("1932", "Vintage 80s Gumby Boogy Double Sided Bodyboarding Chest Logo T-Shirt Small White", "Unbranded", "S", { tag: "none", issues: UNTAGGED }),
  kind("1933", "Vintage 90s Nature Can't Be Restocked Single Stitch T-Shirt Large White", "Fruit of the Loom", "L", { warning: "Your usual price ($27.99) is more than 25% under today's eBay prices ($40) — check the price." }),
  kind("1935", "The Smiths Double Sided Band Photo Lyric Back Print T-Shirt Medium White", "Fruit of the Loom", "M"),
  { sku: "1937", title: "RedHead Men's Polo Shirt Three-Button Placket Ribbed Collar Patriotic Size L Red", brand: "RedHead", size: "L", source: "comps", price: 22, tag: "brand", issues: ['Couldn\'t read the size on the tag, so Size L is a guess from the measurements (22" pit to pit, by your own sizes). Check the tag photo.', 'Between L and XL by the measurements (22" pit to pit): check which fits.'] },
  kind("1940", "Cubbles Single Stitch Baseball Cartoon Bear T-Shirt Small White", "Unbranded", "S", { tag: "none", issues: [...UNTAGGED, 'Between S and M by the measurements (19.5" pit to pit): check which fits.'] }),
  kind("1943", "SpongeBob SquarePants Cartoon Graphic Crewneck Cotton Blend T-Shirt Large White", "Gildan", "L"),
  kind("1946", "Pott & Coke the 801 Bar Single Stitch Soda Advertising T-Shirt Small Royal Blue", "Unbranded", "S", { tag: "none", issues: UNTAGGED }),
  kind("1950", "Sons of Anarchy Double Sided Grim Reaper Charming CA SOA T-Shirt Medium Black", "Gildan", "M"),
  kind("1951", "Mighty Morphin Power Rangers Megazord Blueprint Graphic T-Shirt Large Navy", "Fruit of the Loom", "L"),
  { sku: null, title: "O'Neill Distressed Wave Logo Faded T-Shirt Men's Size 2XL Charcoal Gray", brand: "O'Neill", size: "2XL", source: "comps", price: 20 },
  { sku: null, title: "OG Abel Ogabel Double Sided Crowned Lion Streetwear T-Shirt Size 2XL Black", brand: "OG ABEL", size: "2XL", source: "house", house: 4, price: 24.99 },
  { sku: "1954", title: "Abercrombie and Fitch Scuba Diving Club & Long Sleeve T-Shirt Size XL Navy", brand: "Abercrombie & Fitch", size: "XL", source: "house", house: 3, price: 27.99 },
  kind("1955", "Lsu Tigers Tiger Head College Spiritwear T-Shirt Size 2XL Purple Tultex", "TULTEX", "2XL"),
  kind("1957", "Vintage 00s Buck Wear Hardcore Carnivore Deer Skull T-Shirt Large Dark Green", "Delta", "L"),
  { sku: "1958", title: "Carhartt Gly-Tech Duck Canvas Blanket Lined Jacket Men's Size 3XL Green", brand: "Carhartt", size: "3XL", source: "comps", price: 139.99, tag: "brand", warning: "eBay sellers ask about $140 for items like this, far over your usual $34.99. Check the price.", issues: ['Couldn\'t read the size on the tag, so Size 3XL is a guess from the measurements (27.5" pit to pit, by your own sizes). Check the tag photo.', 'Between 3XL and 2XL by the measurements (27.5" pit to pit): check which fits.', "Outer Shell Material set to Cotton, the usual fabric for this kind of item. Check the care tag."] },
];

function look(r: Row) {
  const itemSpecifics = { Brand: [r.brand], Size: [r.size] };
  const confidence = currentConfidence({ suggestedTitle: r.title, itemSpecifics, issues: r.issues, evidence: { brandFromTag: r.tag !== "none", sizeFromTag: !r.tag } }, 6);
  const { blockers } = getListingReadiness({ photoCount: 6, title: r.title, price: r.price, condition: "Good", shippingMode: "calculated", brand: r.brand, categoryIssues: r.issues });
  return readyCheck({ confidence, blockers, priceOk: true, sellerPriced: false, duplicate: false, hasSku: !!r.sku, requireSku: true, priceSource: r.source, houseCount: r.house, comparableActiveCount: 20, priceWarning: r.warning });
}

describe("Sel's Dec 31 batch: 18 held back, 7 with a real question", () => {
  const held = ROWS.filter((r) => !look(r).ready);
  it("only the real doubts are left", () => {
    expect(ROWS).toHaveLength(18);
    expect(held.map((r) => r.sku ?? r.brand)).toEqual(["1929", "1930", "1933", "1937", "O'Neill", "OG ABEL", "1958"]);
  });
  it("and each one is answered with taps alone", () => {
    const offers = suggestSkus(["1951", null, null, "1954"], [null, null, { read: "1952" }, null]);
    const taps = held.map((r) => {
      const c = look(r);
      const q = quickQuestions({ reasons: c.reasons.map((x) => x.message), price: r.price, size: r.size, skuSuggest: r.sku ? null : offers[r.brand === "O'Neill" ? 1 : 2] });
      expect(q.rest).toEqual([]);
      return q.questions.map((x) => `${x.key}: ${x.choices.map((y) => y.value).join("/")}`).join(", ");
    });
    expect(taps).toEqual([
      "genuine: yes, price: 149.99/34.99", "price: 74.99/26.99", "price: 27.99/39.99", "size: L/XL", "sku: 1952", "sku: 1953", expect.stringContaining("price: 139.99/34.99"),
    ]);
  });
  it("titles are tidied on the way", () => {
    const t = (title: string, brand: string) => harmonizeListing({ title, aspects: { Brand: [brand] } }).title;
    expect(t(ROWS[14].title, "Abercrombie & Fitch")).toBe("Abercrombie and Fitch Scuba Diving Club Long Sleeve T-Shirt Size XL Navy");
    expect(t(ROWS[15].title, "TULTEX")).toMatch(/^LSU Tigers/);
  });
});
