import { describe, it, expect } from "vitest";
import { harmonizeListing, syncSizeInText, fixBrandInTitle, dropFillerWords, addLongSleeve, tidyTitleSlips } from "@/lib/listing-consistency";
import { learnedFixesSafe } from "./listing-consistency.test-helpers";

// Cases are Sel's real listings from Dec 11-12, 2026.
describe("harmonizeListing", () => {
  it("adds Long Sleeve to a long-sleeve shirt titled T-Shirt (SKU 1754)", () => {
    const r = harmonizeListing({ title: "Harley-Davidson Speedway Concord NC Motorcycle T-Shirt Men's Size 2XL Gray", aspects: { "Sleeve Length": ["Long Sleeve"], Brand: ["Harley-Davidson"] } });
    // 86 characters with everything: "Size" then "Men's" make room.
    expect(r.title).toBe("Harley-Davidson Speedway Concord NC Motorcycle Long Sleeve T-Shirt 2XL Gray");
  });
  it("leaves it alone when it wouldn't fit 80 characters", () => {
    const t = "Harley-Davidson Speedway Concord North Carolina Motorcycle Rally T-Shirt XL Gray";
    expect(addLongSleeve(t, { "Sleeve Length": ["Long Sleeve"] })).toBeNull();
  });
  it("drops filler words (SKU 1760)", () => {
    const r = harmonizeListing({ title: "Polo Ralph Lauren Men's T-Shirt Casual Everyday Wear Comfortable Size M Gray", aspects: { "Sleeve Length": ["Long Sleeve"] } });
    expect(r.title).toBe("Polo Ralph Lauren Men's Long Sleeve T-Shirt Size M Gray");
    expect(r.fixes.join(" ")).toMatch(/filler/);
  });
  it("graphic tees aren't Solid", () => {
    const r = harmonizeListing({ title: "Bob Marley Graphic Tee Size 2XL", aspects: { Pattern: ["Solid"], Style: ["Graphic Tee"] } });
    expect(r.aspects.Pattern).toEqual(["Graphic Print"]);
    expect(harmonizeListing({ title: "Carhartt Pocket T-Shirt XL", aspects: { Pattern: ["Solid"] } }).aspects.Pattern).toEqual(["Solid"]);
  });
  it("Organic isn't a fabric (SKU 1753)", () => {
    const r = harmonizeListing({ title: "Whitechapel Band T-Shirt 3XL", aspects: { Material: ["Organic"] } });
    expect(r.aspects.Material).toBeUndefined();
    expect(harmonizeListing({ title: "x y z", aspects: { Material: ["Organic", "Cotton"] } }).aspects.Material).toEqual(["Cotton"]);
  });
  it("fixes a clipped brand word (SKU 1752)", () => {
    expect(fixBrandInTitle("Four Cows Graphic T-Shirt Size XL Gray Gilda", "Gildan").title).toBe("Four Cows Graphic T-Shirt Size XL Gray Gildan");
    // Never touches a word that isn't a near-copy of the brand.
    expect(fixBrandInTitle("Gilded Age Tee", "Gildan").title).toBe("Gilded Age Tee");
  });
  it("changes nothing on a clean listing", () => {
    const r = harmonizeListing({ title: "Carhartt Super Dux Jacket Men's Size XL Black", aspects: { Brand: ["Carhartt"], Pattern: ["Solid"], "Outer Shell Material": ["Polyester"] } });
    expect(r.fixes).toEqual([]);
    expect(r.title).toBe("Carhartt Super Dux Jacket Men's Size XL Black");
  });
  it("filler removal keeps a real title", () => {
    expect(dropFillerWords("Nice Great Perfect").title).toBe("");
    expect(harmonizeListing({ title: "Nice Great Tee", aspects: {} }).title).toBe("Nice Great Tee");
  });
});

describe("syncSizeInText", () => {
  it("updates the old size after a size change (SKU 1752)", () => {
    expect(syncSizeInText("Gildan XL Grey T-Shirt featuring a graphic of four cows at a fence.", "2XL")).toBe("Gildan 2XL Grey T-Shirt featuring a graphic of four cows at a fence.");
    expect(syncSizeInText("Cripple Creek Vest Size Large in Black.", "XL")).toBe("Cripple Creek Vest Size XL in Black.");
    expect(syncSizeInText("Vest in size Medium.", "L")).toBe("Vest in size Large.");
  });
  it("leaves it alone when it already agrees, names two sizes, or names none", () => {
    expect(syncSizeInText("Carhartt Jacket in Black, size XL.", "XL")).toBeNull();
    expect(syncSizeInText("Tagged XL, fits like a 2XL.", "2XL")).toBeNull();
    expect(syncSizeInText("M-65 field jacket in olive.", "L")).toBeNull();
    expect(syncSizeInText("Jeans in blue.", "32x30")).toBeNull();
  });
  it("XXL and 2XL are the same size", () => {
    expect(syncSizeInText("Black tee, XXL.", "2XL")).toBeNull();
  });
});

describe("learn my fixes", () => {
  it("never learns a size label as a brand", () => {
    expect(learnedFixesSafe()).toBe(true);
  });
});

describe("small title slips (Dec 31)", () => {
  it.each([
    ["Peshtigo, Wi Wi T-Shirt Men's Large", "Peshtigo, WI T-Shirt Men's Large"],
    ["Key West Diving Club & Long Sleeve T-Shirt Medium", "Key West Diving Club Long Sleeve T-Shirt Medium"],
    ["Vintage Lsu Tigers T-Shirt Size Xl", "Vintage LSU Tigers T-Shirt Size XL"],
    ["1995 Nfc Champions Tee", "1995 NFC Champions Tee"],
    ["Portland, Or Or Brewing Tee", "Portland, OR Brewing Tee"],
    ["Camp Tee Large &", "Camp Tee Large"],
  ])("%s", (from, to) => expect(tidyTitleSlips(from)).toBe(to));
  it("leaves good titles alone", () => {
    for (const t of ["Abercrombie & Fitch T-Shirt Men's Medium", "Black & White Graphic Tee Large", "Truth, Or Dare T-Shirt Large", "Harley-Davidson T-Shirt Size 2XL", "Levi's 501 Jeans Size 32x30", "Shirt & Hoodie Lot Large"]) expect(tidyTitleSlips(t)).toBe(t);
  });
});
