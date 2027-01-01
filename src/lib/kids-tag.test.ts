import { describe, expect, it } from "vitest";
import { isKidsPath, kidsMismatch, kidsReason, kidsTag, kidsTitle, plainKidsSize, withKidsTag } from "./kids-tag";
import { quickQuestions } from "./quick-questions";
import { pickFitting } from "./category-choice";
import { categoryQueries } from "./garment";

const tag = (size: string, sizeLine = "", tagText = "") => kidsTag({ tag: { size, sizeLine }, tagText });
const youth = { department: "Boys", word: "Youth" } as const;

describe("a child's size on the tag (Dec 31: Youth M listed as men's M)", () => {
  it("reads it wherever the tag says it", () => {
    for (const s of ["Youth M", "YOUTH LARGE", "M Youth", "L (Youth)", "YM", "Kids 10-12", "Boys XL", "3T"]) expect(tag(s), s).not.toBeNull();
    expect(tag("M", "YOUTH MEDIUM (10-12)")).toEqual(youth);
    expect(tag("L", "", "Gildan | Youth L | 100% cotton")).toEqual(youth);
    expect(kidsTag({ tag: { size: "Girls M" } })).toEqual({ department: "Girls", word: "Girls" });
  });
  it("never from an adult tag, a print or other words on the tag", () => {
    for (const s of ["M", "XL", "ADULT 2XL (50-52)(2TG/2XG)", "Medium", "Junior M", "34x32", "14"]) expect(tag(s), s).toBeNull();
    expect(tag("M", "", "Keep away from children. Size M")).toBeNull();
    expect(tag("L", "", "Boys & Girls Club of America L")).toBeNull();
    expect(kidsTag({ tag: { size: "L" }, printedText: "Sonic Youth L", suggestedTitle: "Sonic Youth T-Shirt Large" })).toBeNull();
    expect(tag("Adult S / Youth XL")).toBeNull();
  });
  it("takes the word off the size and fixes the department", () => {
    expect(plainKidsSize("Youth M")).toBe("M");
    expect(plainKidsSize("YXL")).toBe("XL");
    expect(plainKidsSize("Boys Size 10-12")).toBe("10-12");
    const v = withKidsTag({ size: "Youth L", department: "Men", tag: { size: "Youth L" }, specifics: { Department: "Teens", Fit: "Regular" } });
    expect(v).toMatchObject({ size: "L", department: "Boys", tag: { size: "L" }, specifics: { Department: "Boys", Fit: "Regular" } });
    expect(kidsTag(v)).toEqual(youth); // still known after the word is gone
  });
  it("says it in the title, by the size, within 80", () => {
    expect(kidsTitle("Vintage 90s Nike T-Shirt Men's Large Red", youth)).toBe("Vintage 90s Nike T-Shirt Youth Large Red");
    expect(kidsTitle("Dale Earnhardt Nascar T-Shirt Size L Black 3", youth)).toBe("Dale Earnhardt Nascar T-Shirt Youth L Black 3");
    expect(kidsTitle("Gildan Camp Tee Size XL", youth)).toBe("Gildan Camp Tee Youth XL");
    expect(kidsTitle("Gildan Camp T-Shirt Youth Medium", youth)).toBe("Gildan Camp T-Shirt Youth Medium");
    expect(kidsTitle("Nike Youth Graphic Tee Size M", youth)).toBe("Nike Youth Graphic Tee Size M");
    const long = kidsTitle("Peshtigo Wisconsin Fire Department Annual Picnic 1994 Tie Dye T-Shirt Medium Red", youth);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long).toContain("Youth Medium");
  });
  it("never takes an adult category", () => {
    const mens = { id: "15687", path: "Clothing, Shoes & Accessories > Men > Men's Clothing > Shirts > T-Shirts" };
    const boys = { id: "260966", path: "Clothing, Shoes & Accessories > Kids > Boys > Boys' Clothing (Sizes 4 & Up) > Tops, Shirts & T-Shirts" };
    expect(isKidsPath(boys.path)).toBe(true);
    expect(isKidsPath(mens.path)).toBe(false);
    const results = [{ query: "q", suggestions: [mens, boys] }];
    expect(pickFitting("top", results, "T-Shirt", true).categoryId).toBe("260966");
    expect(pickFitting("top", results, "T-Shirt").categoryId).toBe("15687");
    expect(pickFitting("top", [{ query: "q", suggestions: [mens] }], "T-Shirt", true).needsReview).toBe(true);
    expect(categoryQueries({ kind: "top", itemType: "T-Shirt", department: "Boys" })).toContain("boys' T-Shirt");
  });
});

describe("items read before the youth check (Jan 1, 2027)", () => {
  const MENS = "Clothing, Shoes & Accessories > Men > Men's Clothing > Shirts > T-Shirts";
  // As saved for SKUs 1942 and 1943.
  const tee = (size: string) => ({ size, categoryPath: MENS, tag: { size, sizeLine: `Youth ${size}` }, tagText: `GILDAN ACTIVEWEAR / ULTRA BLEND / HEAVYWEIGHT / Youth ${size} / 50% COTTON` });
  it("catches them from what was saved", () => {
    expect(kidsMismatch(tee("M"))).toBe("Youth M");
    expect(kidsMismatch(tee("L"))).toBe("Youth L");
    expect(kidsTitle("SpongeBob SquarePants Patrick Star Squidward Sandy Cheeks T-Shirt Medium White", kidsTag(tee("M"))!)).toBe("SpongeBob SquarePants Patrick Star Squidward Sandy Cheeks T-Shirt Youth Medium");
    const q = quickQuestions({ reasons: [kidsReason("Youth M")], price: 22.99, size: "M" });
    expect(q.rest).toEqual([]);
    expect(q.questions[0].choices.map((c) => c.label)).toEqual(["Make it Youth M", "Keep it adult"]);
  });
  it("quiet when it's settled, already a kids' category, or an adult tag", () => {
    expect(kidsMismatch({ ...tee("M"), kidsOk: true })).toBeNull();
    expect(kidsMismatch({ ...tee("M"), categoryPath: "Clothing, Shoes & Accessories > Kids > Boys > Boys' Clothing (Sizes 4 & Up) > Tops, Shirts & T-Shirts" })).toBeNull();
    expect(kidsMismatch({ size: "M", categoryPath: MENS, tag: { size: "M", sizeLine: "ADULT M" } })).toBeNull();
    expect(kidsMismatch({ ...tee("XL"), categoryPath: "Sports Mem, Cards & Fan Shop > Fan Apparel & Souvenirs > Football-NFL" })).toBeNull();
    expect(kidsMismatch(null)).toBeNull();
  });
});
