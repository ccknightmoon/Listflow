import { describe, expect, it } from "vitest";
import { cleanItemId, ebayItemUrl, ebayOrderUrl, ebayReviseUrl, signedInAsNote } from "./ebay-links";

describe("ebay-links", () => {
  it("view URL is the public /itm page", () => {
    expect(ebayItemUrl("356123456789")).toBe("https://www.ebay.com/itm/356123456789");
    expect(ebayItemUrl(356123456789)).toBe("https://www.ebay.com/itm/356123456789");
  });

  it("edit URL is eBay's Revise page, never the old /sh/edit-item path", () => {
    const u = ebayReviseUrl("356123456789");
    expect(u).toBe("https://www.ebay.com/sl/list?mode=ReviseItem&itemId=356123456789");
    expect(u).not.toContain("edit-item");
  });

  it("missing or malformed item ids give null (button hidden)", () => {
    for (const bad of [null, undefined, "", "  ", "abc", "12345", "35612345678x", "SKU-1749", "1".repeat(20)]) {
      expect(cleanItemId(bad)).toBeNull();
      expect(ebayItemUrl(bad)).toBeNull();
      expect(ebayReviseUrl(bad)).toBeNull();
    }
    expect(cleanItemId(" 356123456789 ")).toBe("356123456789");
  });

  it("order URL prefers the real order number", () => {
    expect(ebayOrderUrl({ orderId: "12-34567-89012", listingId: "356123456789", transactionId: "1" }))
      .toBe("https://www.ebay.com/sh/ord/details?orderid=12-34567-89012");
    expect(ebayOrderUrl({ orderId: "12-34567-89012!5000000000001" }))
      .toBe("https://www.ebay.com/sh/ord/details?orderid=12-34567-89012");
  });

  it("order URL falls back to the legacy itemId-transactionId key", () => {
    expect(ebayOrderUrl({ listingId: "356123456789", transactionId: "2468013579" }))
      .toBe("https://www.ebay.com/sh/ord/details?orderid=356123456789-2468013579");
    expect(ebayOrderUrl({ orderId: null, listingId: "356123456789", transactionId: "0" }))
      .toBe("https://www.ebay.com/sh/ord/details?orderid=356123456789-0");
  });

  it("order URL is null without usable ids", () => {
    expect(ebayOrderUrl({})).toBeNull();
    expect(ebayOrderUrl({ listingId: "356123456789" })).toBeNull();
    expect(ebayOrderUrl({ listingId: "356123456789", transactionId: "" })).toBeNull();
    expect(ebayOrderUrl({ listingId: "", transactionId: "5" })).toBeNull();
    expect(ebayOrderUrl({ orderId: "<script>" })).toBeNull();
  });

  it("signed-in note uses the stored eBay username, else nothing", () => {
    expect(signedInAsNote("funkyvau_31")).toBe("Opens eBay — make sure you're signed in as funkyvau_31");
    expect(signedInAsNote(null)).toBeNull();
    expect(signedInAsNote("  ")).toBeNull();
  });
});

describe("no hand-built eBay edit links", () => {
  it("nothing in src links to the non-existent /sh/edit-item page", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f) && !f.endsWith("ebay-links.test.ts") && !f.endsWith("ebay-links.ts")) {
          if (readFileSync(p, "utf8").includes("/sh/edit-item")) hits.push(p);
        }
      }
    };
    walk(join(process.cwd(), "src"));
    expect(hits).toEqual([]);
  });
});
