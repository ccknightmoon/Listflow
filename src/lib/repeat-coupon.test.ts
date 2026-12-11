import { describe, expect, it } from "vitest";
import { buildCouponPromotion, couponSlipLines, makeCouponCode, parseRepeatCoupon, validCoupon, validCouponCode } from "@/lib/repeat-coupon";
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
    const b = buildCouponPromotion({ code: "THANKS-ABC12", percent: 10, minSpend: 25, start: new Date("2026-12-11T00:00:00Z"), days: 180 });
    expect(b.promotionType).toBe("CODED_COUPON");
    expect(b.couponConfiguration).toEqual({ couponCode: "THANKS-ABC12", couponType: "PRIVATE_SINGLE_SELLER_COUPON", maxCouponRedemptionPerUser: 1 });
    expect(b.discountRules[0].discountSpecification.minAmount.value).toBe("25.00");
    expect(b.description.length).toBeLessThanOrEqual(50);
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
