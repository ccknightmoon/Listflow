import { describe, expect, it } from "vitest";
import { buildCouponPromotion, cleanCouponCode, couponSlipLines, couponStatus, couponWarning, makeCouponCode, monthsToDays, parseRepeatCoupon, promotionIdFromLocation, validCoupon, validCouponCode } from "@/lib/repeat-coupon";
import { aiCoverIndex, withCoverFirst } from "@/lib/photo-enhance";

describe("thank-you coupon", () => {
  it("makes codes eBay accepts", () => {
    for (let i = 0; i < 50; i++) expect(validCouponCode(makeCouponCode())).toBe(true);
    expect(validCouponCode("SHORT")).toBe(false);
    expect(validCouponCode("A-B-C-DEFGH")).toBe(false); // three dashes
    expect(validCouponCode("THANKS-ABC12")).toBe(true);
  });
  it("checks percent and minimum", () => {
    expect(validCoupon(10, 25)).toBeNull();
    expect(validCoupon(70, 25)).not.toBeNull();
    expect(validCoupon(10, -1)).not.toBeNull();
  });
  it("builds a private, one-use coupon", () => {
    const b = buildCouponPromotion({ code: "THANKS-ABC12", percent: 10, minSpend: 25, start: new Date("2026-12-11T00:00:00Z"), days: 180, imageUrl: "https://app.example/coupon-500.png" });
    expect(b.promotionType).toBe("CODED_COUPON");
    expect(b.couponConfiguration).toEqual({ couponCode: "THANKS-ABC12", couponType: "PRIVATE_SINGLE_SELLER_COUPON", maxCouponRedemptionPerUser: 1 });
    expect(b.discountRules[0].discountSpecification.minAmount.value).toBe("25.00");
    expect(b.description.length).toBeLessThanOrEqual(50);
    // eBay requires these on coded coupons.
    expect(b.promotionImageUrl).toBe("https://app.example/coupon-500.png");
    expect(b.discountRules[0].maxDiscountAmount).toEqual({ value: "25.00", currency: "USD" });
    expect(b.budget.currency).toBe("USD");
    expect(b.promotionStatus).toBe("SCHEDULED");
    expect(b.endDate).toBe("2027-06-09T00:00:00.000Z");
  });
  it("sends no minimum as $1", () => {
    const b = buildCouponPromotion({ code: "THANKS-ABC12", percent: 10, minSpend: 0, start: new Date(), imageUrl: "https://x.y/c.png" });
    expect(b.discountRules[0].discountSpecification.minAmount.value).toBe("1.00");
  });
  it("cleans a typed code", () => {
    expect(cleanCouponCode(" funky thanks ")).toBe("FUNKYTHANKS");
    expect(cleanCouponCode("funky-10")).toBe("FUNKY-10");
    expect(cleanCouponCode("abc")).toBeNull();
    expect(cleanCouponCode("FUNKY!THANKS")).toBeNull();
  });
  it("reads eBay's promotion id from the Location header", () => {
    expect(promotionIdFromLocation("https://api.ebay.com/sell/marketing/v1/item_promotion/12345@EBAY_US")).toBe("12345@EBAY_US");
    expect(promotionIdFromLocation("/sell/marketing/v1/item_promotion/9876")).toBe("9876");
    expect(promotionIdFromLocation(undefined)).toBeNull();
  });
  it("knows when a code is ending, ended, or too close to print", () => {
    const now = Date.parse("2027-01-01T00:00:00Z");
    const c = { code: "THANKS-ABC12", percent: 10, minSpend: 25, viaListflow: true };
    expect(couponStatus({ ...c, endDate: "2027-06-01T00:00:00Z" }, now)).toMatchObject({ state: "active", printable: true });
    expect(couponStatus({ ...c, endDate: "2027-01-15T00:00:00Z" }, now)).toMatchObject({ state: "ending", printable: true, daysLeft: 14 });
    expect(couponStatus({ ...c, endDate: "2027-01-06T00:00:00Z" }, now)).toMatchObject({ state: "ending", printable: false });
    const old = couponStatus({ ...c, endDate: "2026-12-01T00:00:00Z" }, now);
    expect(old.state).toBe("expired");
    expect(old.coupon?.code).toBe("THANKS-ABC12");
    expect(couponStatus(null, now).coupon).toBeNull();
  });
  it("keeps the promotion id and the cap", () => {
    const c = parseRepeatCoupon({ code: "THANKS-ABC12", percent: 10, minSpend: 25, endDate: "2027-06-01T00:00:00Z", viaListflow: true, promotionId: "55@EBAY_US", maxOff: 25 }, Date.parse("2026-12-10T00:00:00Z"))!;
    expect(c.promotionId).toBe("55@EBAY_US");
    expect(couponSlipLines(c).terms).toContain("Up to $25 off");
  });
  it("warns when a code could cost too much", () => {
    expect(couponWarning(10, 25)).toBeNull();
    expect(couponWarning(20, 0)).not.toBeNull();
    expect(couponWarning(20, 10)).not.toBeNull();
    expect(monthsToDays(6)).toBe(182);
  });
  it("prints visible terms and drops expired coupons", () => {
    const c = parseRepeatCoupon({ code: "THANKS-ABC12", percent: 10, minSpend: 25, endDate: "2027-06-01T00:00:00Z", viaListflow: true }, Date.parse("2026-12-10T00:00:00Z"))!;
    const l = couponSlipLines(c);
    expect(l.headline).toContain("THANKS-ABC12");
    expect(l.terms).toContain("$25.00");
    expect(l.terms).toContain("One use per buyer");
    expect(parseRepeatCoupon({ ...c, endDate: "2026-01-01T00:00:00Z" })).toBeNull();
  });
});

describe("AI first-photo pick", () => {
  it("moves the picked photo to the front, never a tape photo", () => {
    expect(aiCoverIndex(2, 5)).toBe(2);
    expect(aiCoverIndex("1", 5)).toBe(1);
    expect(aiCoverIndex(0, 5)).toBe(0);
    expect(aiCoverIndex(9, 5)).toBe(0);
    expect(aiCoverIndex(3, 5, [3])).toBe(0);
    expect(aiCoverIndex(null, 5)).toBe(0);
    expect(withCoverFirst(["front", "back", "tag"], aiCoverIndex(1, 3))).toEqual(["back", "front", "tag"]);
  });
});
