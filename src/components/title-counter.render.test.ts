import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import TitleCounter from "./TitleCounter";
import { ebayTitleLength, titleTone, titleLengthError, EBAY_TITLE_MAX } from "@/lib/title-length";
import { draftFieldsError } from "@/lib/input-validation";

const html = (t: string) => renderToStaticMarkup(createElement(TitleCounter, { title: t }));

describe("title character counter (x/80)", () => {
  it("counts like eBay: trimmed, one per character (emoji/accents/& count once)", () => {
    expect(ebayTitleLength("  Levi's 501  ")).toBe(10);
    expect(ebayTitleLength("Café")).toBe(4);
    expect(ebayTitleLength("Café")).toBe(4); // decomposed accent normalised
    expect(ebayTitleLength("Tom & Jerry")).toBe(11);
    expect(ebayTitleLength("🔥 Tee")).toBe(5);
    expect(ebayTitleLength(null)).toBe(0);
  });
  it("amber near the limit, red over it", () => {
    expect(titleTone(10)).toBe("ok");
    expect(titleTone(71)).toBe("ok");
    expect(titleTone(72)).toBe("near");
    expect(titleTone(80)).toBe("near");
    expect(titleTone(81)).toBe("over");
    expect(html("a".repeat(30))).toContain("30/80");
    expect(html("a".repeat(30))).toContain('data-tone="ok"');
    expect(html("a".repeat(75))).toContain('data-tone="near"');
    const over = html("a".repeat(85));
    expect(over).toContain("85/80");
    expect(over).toContain('data-tone="over"');
    expect(over).toContain("too long for eBay");
  });
  it("the server refuses a title over 80 (create and update)", () => {
    expect(titleLengthError("a".repeat(EBAY_TITLE_MAX))).toBeNull();
    expect(titleLengthError("a".repeat(81))).toMatch(/81 characters — eBay allows 80/);
    expect(draftFieldsError({ title: "a".repeat(81) })).toMatch(/eBay allows 80/);
    expect(draftFieldsError({ title: "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Men's Medium Fruit of the Loom" })).toBeNull();
    expect(draftFieldsError({ suggestedPrice: 10 })).toBeNull(); // no title in the body = nothing to check
  });
  it("every title box has the counter and blocks typing past 80", () => {
    const read = (f: string) => readFileSync(f, "utf8");
    for (const f of ["src/app/drafts/[id]/page.tsx", "src/app/new-listing/page.tsx", "src/app/batch-upload/page.tsx"]) {
      const src = read(f);
      expect(src, f).toContain("<TitleCounter");
      expect(src, f).toMatch(/maxLength=\{80\}/);
    }
    // swipe review shows the title (read-only) with its count
    expect(read("src/components/ReviewQueue.tsx")).toContain("<TitleCounter");
  });
});
