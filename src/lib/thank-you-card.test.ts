import { describe, expect, it } from "vitest";
import {
  blockedReasons, cardContent, cardFromRow, cardOrders, careTipFor, CARE_TIP_BY_KIND, CARE_TIPS, DEFAULT_CARD, fillNote, firstName,
  NOTE_MAX, NOTE_STYLES, parseCardBody, softWarning, HELP_LINE,
} from "./thank-you-card";

describe("note suggestions", () => {
  const all = NOTE_STYLES.flatMap((s) => s.notes.map((n) => n.text));
  it("has 7 styles of 4 notes, each eBay-safe and short enough", () => {
    expect(NOTE_STYLES).toHaveLength(7);
    for (const s of NOTE_STYLES) expect(s.notes).toHaveLength(4);
    for (const t of all) {
      expect(blockedReasons(t)).toEqual([]);
      expect(softWarning(t)).toBeNull();
      expect(t.length).toBeLessThanOrEqual(NOTE_MAX);
    }
  });
  it("reads fine with and without a buyer name / shop name", () => {
    for (const t of all) {
      const blank = fillNote(t, "", "");
      expect(blank).not.toMatch(/[{}]|,\s*[.!?]|\s[.,!?]/);
      expect(fillNote(t, "Jess", "Funky Vault")).not.toMatch(/[{}]/);
    }
  });
  it("care tips fit on a line", () => {
    for (const t of [...CARE_TIPS, ...Object.values(CARE_TIP_BY_KIND)]) expect(t.length).toBeLessThanOrEqual(60);
  });
});

describe("blockedReasons", () => {
  it.each([
    ["Visit www.myshop.com", "web links"],
    ["shop at funkyvault.shop", "web links"],
    ["email me at a.b@gmail.com", "email addresses"],
    ["follow @funkyvault", "@handles"],
    ["call 305-555-1234", "phone numbers"],
    ["Please leave positive feedback", "asking for feedback"],
    ["Leave us 5 stars!", "asking for star ratings"],
    ["Find us on Instagram", "other sites or payment apps"],
    ["Buy direct and save", "selling outside eBay"],
  ])("blocks %s", (text, reason) => {
    expect(blockedReasons(text).map((b) => b.reason)).toContain(reason);
  });
  it("lets normal notes and percentages through", () => {
    expect(blockedReasons("Thanks! 10% off your next order. Wash cold, hang dry.")).toEqual([]);
  });
  it("only warns on review", () => {
    expect(blockedReasons("I review every piece")).toEqual([]);
    expect(softWarning("I review every piece")).toMatch(/review/);
  });
});

describe("fill-ins", () => {
  it("first name tidy", () => {
    expect(firstName("JESSICA M SMITH")).toBe("Jessica");
    expect(firstName("o'neil")).toBe("O'neil");
    expect(firstName("")).toBe("");
    expect(firstName("12345")).toBe("");
  });
  it("drops a blank name cleanly", () => {
    expect(fillNote("Enjoy your new find, {name}. Thanks again!", "", "")).toBe("Enjoy your new find. Thanks again!");
    expect(fillNote("Thank you for shopping small with {shop}.", "", "  ")).toBe("Thank you for shopping small with our shop.");
  });
  it("care tip by kind, leather wins for leather jackets", () => {
    expect(careTipFor("jeans", "Levi's 501")).toBe(CARE_TIP_BY_KIND.jeans);
    expect(careTipFor("jacket", "Vintage Leather Jacket")).toBe(CARE_TIP_BY_KIND.leather);
    expect(careTipFor(null, "Mystery")).toBe(CARE_TIP_BY_KIND.other);
  });
});

describe("settings parse", () => {
  it("defaults when empty / junk", () => {
    expect(cardFromRow(null)).toEqual(DEFAULT_CARD);
    expect(cardFromRow({ layout: "wild", paper: "a4", font: 3 })).toEqual(DEFAULT_CARD);
  });
  it("keeps valid choices", () => {
    const v = cardFromRow({ layout: "bigCoupon", paper: "letter", font: "typewriter", showName: false, careMode: "off" });
    expect(v).toMatchObject({ layout: "bigCoupon", paper: "letter", font: "typewriter", showName: false, careMode: "off" });
  });
  it("rejects blocked words and bad logos on save", () => {
    expect(parseCardBody({ note: "Leave 5 stars please" })).toHaveProperty("error");
    expect(parseCardBody({ shopName: "insta @shop" })).toHaveProperty("error");
    expect(parseCardBody({ logo: { src: "javascript:alert(1)" } })).toHaveProperty("error");
    expect(parseCardBody({ note: "x".repeat(NOTE_MAX + 1) })).toHaveProperty("error");
    const ok = parseCardBody({ note: "Thanks!", logo: { src: "data:image/png;base64,AAAA", darkness: 99, size: "l" } });
    expect("value" in ok && ok.value.logo).toMatchObject({ darkness: 50, size: "l", style: "solid", removeBg: true, invert: false });
  });
});

describe("card content", () => {
  const coupon = { percent: 10, code: "THANKS-ABCDE", minSpend: 25, terms: "terms" };
  it("greets by first name and fills the note", () => {
    const c = cardContent({ ...DEFAULT_CARD, note: "Enjoy, {name}!" }, { buyerName: "JESS DOE", titles: ["Levi's Jeans"], kind: "jeans" }, coupon);
    expect(c).toEqual({ headline: "Thank you, Jess!", note: "Enjoy, Jess!", coupon, help: HELP_LINE, care: CARE_TIP_BY_KIND.jeans });
  });
  it("respects the off switches", () => {
    const c = cardContent({ ...DEFAULT_CARD, showName: false, showCoupon: false, showHelp: false, careMode: "off", note: "Hi {name}" }, { buyerName: "Jess" }, coupon);
    expect(c).toEqual({ headline: "Thank you!", note: "Hi", coupon: null, help: null, care: null });
  });
  it("one card per order, care tip from the priciest item", () => {
    const rows = [
      { orderId: "A", price: 10, title: "Graphic Tee", address: { name: "Sam Lee" } },
      { orderId: "A", price: 40, title: "Carhartt Jacket", address: { name: "Sam Lee" } },
      { orderId: null, price: 20, title: "Levi's Jeans", address: null },
    ];
    const out = cardOrders(rows, (r) => r.title);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ buyerName: "Sam Lee", titles: ["Carhartt Jacket", "Graphic Tee"], kind: "jacket" });
    expect(out[1].kind).toBe("jeans");
  });
});
