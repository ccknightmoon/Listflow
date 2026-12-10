import { describe, it, expect } from "vitest";
import { brandMisuse, sanitizeListingDescription, titlePolicyIssues, isEbayUrl, crossListablePhotos } from "./listing-policy";
import { finalizeListingDescription } from "./store-intro";
import { buildDescriptionHtml } from "./item-specifics";

describe("sanitizeListingDescription (eBay active content + links policy)", () => {
  it("removes scripts, iframes, forms, embeds and event handlers", () => {
    const html = `<p onclick="x()">Hi</p><script>alert(1)</script><iframe src="https://x.com"></iframe><form action="/a"><input name="q"></form><embed src="a.swf"><object data="b"></object><img src="https://i.ebayimg.com/a.jpg" onerror="steal()">`;
    const out = sanitizeListingDescription(html);
    expect(out).not.toMatch(/script|iframe|<form|<input|<embed|<object|onclick|onerror/i);
    expect(out).toContain("<p>Hi</p>");
    expect(out).toContain(`<img src="https://i.ebayimg.com/a.jpg">`);
  });
  it("drops javascript:/data: URLs", () => {
    expect(sanitizeListingDescription(`<a href="javascript:void(0)">x</a>`)).not.toMatch(/javascript/i);
    expect(sanitizeListingDescription(`<img src="data:image/png;base64,AAA">`)).not.toMatch(/data:/);
  });
  it("keeps eBay links, unlinks off-eBay links but keeps their text", () => {
    const out = sanitizeListingDescription(`<a href="https://www.ebay.com/str/funkyvault">My store</a> <a href="https://poshmark.com/closet/me">Posh</a>`);
    expect(out).toContain(`<a href="https://www.ebay.com/str/funkyvault">My store</a>`);
    expect(out).toContain("<span>Posh</span>");
    expect(out).not.toContain("poshmark.com");
  });
  it("leaves Listflow's own template untouched and is idempotent", () => {
    const html = buildDescriptionHtml({ title: "Nike Hoodie", summary: "Warm & soft", details: [["Brand", "Nike"]], measurements: [], conditionLabel: "Pre-owned", flaws: null, notes: "Ships fast", sku: "1740" } as never);
    expect(sanitizeListingDescription(html)).toBe(html);
    const once = sanitizeListingDescription(`<p>a</p><script>x</script><a href="http://evil.test">b</a>`);
    expect(sanitizeListingDescription(once)).toBe(once);
  });
  it("runs on every description sent to eBay (finalizeListingDescription)", () => {
    const out = finalizeListingDescription(`<p>Hi</p><script>bad()</script>`, null);
    expect(out).toBe("<p>Hi</p>");
  });
  it("isEbayUrl only accepts eBay-owned hosts", () => {
    expect(isEbayUrl("https://i.ebayimg.com/images/g/x/s-l1600.jpg")).toBe(true);
    expect(isEbayUrl("https://www.ebay.co.uk/itm/1")).toBe(true);
    expect(isEbayUrl("https://ebay.com.evil.test/x")).toBe(false);
    expect(isEbayUrl("https://notebay.com")).toBe(false);
    expect(isEbayUrl("/api/photo/abc")).toBe(false);
  });
});

describe("titlePolicyIssues (keyword spam / other brands)", () => {
  it("is quiet for a normal title", () => {
    expect(titlePolicyIssues("Vintage 90s Nike Center Swoosh Crewneck Sweatshirt Men's XL Gray")).toEqual([]);
    expect(titlePolicyIssues("Levi's 505 Like New Jeans 34x30")).toEqual([]);
    expect(titlePolicyIssues("NFL Dallas Cowboys Jersey NWT Size L")).toEqual([]);
  });
  it("flags L@@K, WOW!!, repeated symbols", () => {
    expect(titlePolicyIssues("L@@K Rare Vintage Tee").join(" ")).toMatch(/L@@K/);
    expect(titlePolicyIssues("WOW!! Vintage Tee").join(" ")).toMatch(/WOW/);
    expect(titlePolicyIssues("Vintage Tee !!!").join(" ")).toMatch(/repeated symbols/);
  });
  it("flags another brand used as a comparison", () => {
    expect(titlePolicyIssues("Hoodie not Supreme Box Logo").join(" ")).toMatch(/another brand/);
    expect(titlePolicyIssues("Bag similar to Coach Leather").join(" ")).toMatch(/another brand/);
  });
  it("flags long all-caps titles", () => {
    expect(titlePolicyIssues("VINTAGE CARHARTT DETROIT JACKET BROWN").join(" ")).toMatch(/ALL CAPS/);
  });
});

describe("crossListablePhotos", () => {
  it("keeps the seller's own uploads and leaves out eBay-hosted copies", () => {
    expect(crossListablePhotos(["https://x.supabase.co/storage/v1/object/public/photos/a.jpg", "https://i.ebayimg.com/b.jpg", "/api/photo/c"])).toEqual({
      photos: ["https://x.supabase.co/storage/v1/object/public/photos/a.jpg", "/api/photo/c"],
      ebayHosted: 1,
    });
  });
});

describe("brandMisuse (blocks listing: another brand's name)", () => {
  it("catches '<brand> style / inspired / type' and 'like <brand>' in title or description", () => {
    expect(brandMisuse(["Vintage Chanel Style Tweed Jacket"], "Unbranded")).toEqual(["Chanel Style"]);
    expect(brandMisuse(["Supreme Inspired Box Logo Hoodie"], null)).toEqual(["Supreme Inspired"]);
    expect(brandMisuse(["Gucci Type Belt Bag"], null)).toEqual(["Gucci Type"]);
    expect(brandMisuse(["Cotton tee.", "Fits like Levi's 505 jeans"], "Wrangler")).toEqual(["like Levi's"]);
    expect(brandMisuse(["Track jacket", "<p>Looks like Prada nylon</p>"], null)).toContain("like Prada");
    expect(brandMisuse(["Denim jacket not Wrangler"], "Levi's")).toEqual(["not Wrangler"]);
  });
  it("leaves the item's own brand and ordinary words alone", () => {
    expect(brandMisuse(["Nike Style 90s Windbreaker"], "Nike")).toEqual([]);
    expect(brandMisuse(["Polo Ralph Lauren Style Oxford"], "Ralph Lauren")).toEqual([]);
    expect(brandMisuse(["Vintage Western Style Pearl Snap Shirt", "Fits like a medium. Style: Bomber. Like new."], "Wrangler")).toEqual([]);
    expect(brandMisuse(["Military Style Field Jacket", "Hawaiian Style Aloha Shirt"], null)).toEqual([]);
  });
});

describe("brand families", () => {
  it("lets a Nike item mention Air Jordan style", async () => {
    const { brandMisuse } = await import("./listing-policy");
    expect(brandMisuse(["Nike Air Jordan style sneakers"], "Nike")).toEqual([]);
    expect(brandMisuse(["Supreme style tee"], "Nike").length).toBeGreaterThan(0);
  });
});

import { usedClothingBlock, buyerTextIssues, buyerTextError } from "./listing-policy";

describe("usedClothingBlock (eBay used clothing policy)", () => {
  const used = "Good - minor flaws";
  it("blocks used underwear and socks", () => {
    expect(usedClothingBlock({ title: "Vintage Hanes Boxer Briefs Men's Large", condition: used })).toMatch(/underwear/);
    expect(usedClothingBlock({ title: "Calvin Klein Briefs 3 Pack M", condition: "Excellent used" })).toMatch(/underwear/);
    expect(usedClothingBlock({ title: "Nike Crew Socks Large", condition: used })).toMatch(/socks/);
    expect(usedClothingBlock({ title: "Lot", itemType: "Panties", condition: used })).toMatch(/underwear/);
  });
  it("allows new items, bras, swimwear and look-alike words", () => {
    expect(usedClothingBlock({ title: "Hanes Boxer Briefs NWT", condition: "New with tags" })).toBeNull();
    expect(usedClothingBlock({ title: "Nike Socks 6 Pack", condition: "New without tags" })).toBeNull();
    expect(usedClothingBlock({ title: "Victoria's Secret Bra 34B", condition: used })).toBeNull();
    expect(usedClothingBlock({ title: "Speedo Swim Briefs Men's 32", condition: used })).toBeNull();
    expect(usedClothingBlock({ title: "Leather Briefcase Brown", condition: used })).toBeNull();
    expect(usedClothingBlock({ title: "Sock Monkey Graphic T-Shirt L", condition: used })).toBeNull();
    expect(usedClothingBlock({ title: "Boxer Dog Graphic Tee XL", condition: used })).toBeNull();
    expect(usedClothingBlock({ title: "Pantyhose Sheer Nude", condition: used })).toBeNull();
  });
});

describe("buyerTextIssues (eBay member-to-member contact policy)", () => {
  it("flags contact details and off-eBay deals", () => {
    expect(buyerTextIssues("Email me at sel@example.com")).toContain("an email address");
    expect(buyerTextIssues("Call 305-555-1234 any time")).toContain("a phone number");
    expect(buyerTextIssues("See more at www.mystore.com")).toContain("a link to another website");
    expect(buyerTextIssues("I have it on Poshmark too")).toContain("another app or selling site");
    expect(buyerTextIssues("I can take Venmo")).toContain("a payment app outside eBay");
    expect(buyerTextIssues("We could do it outside eBay")).toContain("an offer to deal outside eBay");
    expect(buyerTextError("text me 3055551234")).toMatch(/eBay doesn't allow/);
  });
  it("allows normal replies, eBay links, tracking and order numbers", () => {
    expect(buyerTextIssues("Hi! Pit to pit is 22 in. Thanks for asking.")).toEqual([]);
    expect(buyerTextIssues("Here it is: https://www.ebay.com/itm/123456789012")).toEqual([]);
    expect(buyerTextIssues("Tracking 9400111899223344556677 for order 12-34567-89012")).toEqual([]);
    expect(buyerTextIssues("Great buyer, quick payment. Thank you!")).toEqual([]);
    expect(buyerTextIssues("Size is 10.5, price is $24.99")).toEqual([]);
  });
});
