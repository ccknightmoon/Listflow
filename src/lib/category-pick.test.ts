import { describe, expect, it } from "vitest";
import { categoryFits, classifyGarment } from "@/lib/garment";
import { pickFitting, rankCategoryOptions } from "@/lib/category-choice";

// Sel, Dec 12: a Gildan crewneck sweatshirt landed in Men's Accessories > Hats.
describe("category picks for tops", () => {
  it("knows a crewneck is a top, not unknown", () => {
    expect(classifyGarment("Crewneck", "Vintage 90s Bermuda Dunes Golf Embroidered Crewneck")).not.toBe("unknown");
    expect(classifyGarment("Crewneck Sweatshirt", "Gildan Golf Sweatshirt")).not.toBe("unknown");
  });

  it("rejects an accessories category for an item that isn't one", () => {
    const hats = "Clothing, Shoes & Accessories > Men > Men's Accessories > Hats";
    expect(categoryFits("unknown", hats, { itemText: "Sweatshirt Vintage 90s Bermuda Dunes Golf" }).ok).toBe(false);
    expect(categoryFits("unknown", hats, { itemText: "Golf Hat Vintage Snapback" }).ok).toBe(true);
  });

  it("pickFitting skips the hats suggestion for a sweatshirt", () => {
    const results = [{ query: "golf sweatshirt", suggestions: [
      { id: "52365", path: "Clothing, Shoes & Accessories > Men > Men's Accessories > Hats" },
      { id: "155183", path: "Clothing, Shoes & Accessories > Men > Men's Clothing > Activewear > Activewear Tops" },
    ] }] as Parameters<typeof pickFitting>[1];
    for (const kind of [classifyGarment("Sweatshirt", "Vintage 90s Golf Sweatshirt"), "unknown" as const]) {
      expect(pickFitting(kind, results, "Sweatshirt Vintage 90s Golf Sweatshirt").categoryId).not.toBe("52365");
    }
  });

  it("ranks fitting categories first and drops repeats", () => {
    const out = rankCategoryOptions([
      { id: "1", fits: false },
      { id: "2", fits: true },
      { id: "1", fits: false },
      { id: "3", fits: true },
    ]);
    expect(out.map((c) => c.id)).toEqual(["2", "3", "1"]);
  });
});
