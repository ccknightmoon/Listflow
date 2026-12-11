// Repeat-buyer coupon printed on packing slips (Dec 10, 2026, Sel picked
// advisor idea #4). eBay "coded coupon", PRIVATE type: not shown on eBay,
// handed out on the slip. eBay's rules (Seller Center → Coded coupons):
// Store subscribers only; codes shared off eBay need visible terms and a
// link to eBay's buyer terms; buyers redeem on eBay; coupons don't stack
// with volume pricing (the buyer gets the better one). Pure + tested.

export interface RepeatCoupon {
  code: string;
  percent: number;
  minSpend: number;
  endDate: string;
  /** true = made by Listflow through eBay's API; false = typed in after making it in Seller Hub. */
  viaListflow: boolean;
}

export const RECOMMENDED_COUPON = { percent: 10, minSpend: 25, days: 180 } as const;
export const BUYER_TERMS_URL = "https://www.ebay.com/help/policies/member-behavior-policies/user-agreement?id=4259";

/** eBay: 8-15 letters/digits, at most two dashes. */
export function validCouponCode(c: unknown): c is string {
  return typeof c === "string" && /^[A-Za-z0-9-]{8,15}$/.test(c) && (c.match(/-/g) ?? []).length <= 2 && /[A-Za-z0-9]/.test(c);
}

export function makeCouponCode(rand: () => number = Math.random): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 5; i++) s += abc[Math.floor(rand() * abc.length)];
  return `THANKS-${s}`;
}

export function validCoupon(percent: unknown, minSpend: unknown): string | null {
  if (typeof percent !== "number" || !Number.isInteger(percent) || percent < 5 || percent > 50) return "Discount must be 5-50%.";
  if (typeof minSpend !== "number" || !Number.isFinite(minSpend) || minSpend < 0 || minSpend > 1000) return "Minimum spend must be $0-$1,000.";
  return null;
}

/** createItemPromotion body for a private coded coupon (one use per buyer). */
export function buildCouponPromotion(c: { code: string; percent: number; minSpend: number; start: Date; days?: number }) {
  const end = new Date(c.start.getTime() + (c.days ?? RECOMMENDED_COUPON.days) * 86_400_000);
  return {
    name: "Listflow - thank-you coupon",
    description: `${c.percent}% off your next order`.slice(0, 50),
    marketplaceId: "EBAY_US",
    promotionStatus: "SCHEDULED",
    promotionType: "CODED_COUPON",
    startDate: c.start.toISOString(),
    endDate: end.toISOString(),
    couponConfiguration: { couponCode: c.code, couponType: "PRIVATE_SINGLE_SELLER_COUPON", maxCouponRedemptionPerUser: 1 },
    inventoryCriterion: { inventoryCriterionType: "INVENTORY_ANY" },
    discountRules: [{
      discountSpecification: { minAmount: { value: c.minSpend.toFixed(2), currency: "USD" } },
      discountBenefit: { percentageOffOrder: String(c.percent) },
      ruleOrder: 1,
    }],
  };
}

export function parseRepeatCoupon(v: unknown, now = Date.now()): RepeatCoupon | null {
  const o = (v && typeof v === "object" ? v : null) as Partial<RepeatCoupon> | null;
  if (!o || !validCouponCode(o.code) || typeof o.percent !== "number" || typeof o.endDate !== "string") return null;
  if (Date.parse(o.endDate) <= now) return null;
  return { code: o.code, percent: o.percent, minSpend: typeof o.minSpend === "number" ? o.minSpend : 0, endDate: o.endDate, viaListflow: o.viaListflow === true };
}

/** The lines printed on the slip (terms must be visible, per eBay). */
export function couponSlipLines(c: RepeatCoupon): { headline: string; terms: string } {
  const until = new Date(c.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return {
    headline: `Thank you! ${c.percent}% off your next order from our eBay store with code ${c.code}`,
    terms: `Use at checkout on eBay${c.minSpend > 0 ? ` on orders of $${c.minSpend.toFixed(2)} or more` : ""}. One use per buyer. Expires ${until}. Can't be combined with other discounts. eBay buyer terms: ebay.com/help/policies`,
  };
}
