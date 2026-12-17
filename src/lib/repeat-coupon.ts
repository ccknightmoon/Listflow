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
  /** eBay's promotion id (from the Location header), so Listflow can end it. Missing on typed-in codes. */
  promotionId?: string;
  /** Largest discount one order can get (eBay requires a cap on coded coupons). */
  maxOff?: number;
}

/** Choices on the card screen. The first of each is the recommendation. */
export const COUPON_PERCENTS = [10, 15, 20] as const;
export const COUPON_MINS = [25, 35, 0] as const;
export const COUPON_MONTHS = [6, 3, 12] as const;
/** eBay requires a maximum discount per order on coded coupons. */
export const COUPON_MAX_OFF = 25;
/** eBay pauses a coupon at 90% of its budget; this is a ceiling on total discounts, not a charge. */
export const COUPON_BUDGET = 2000;
/** A code ending sooner than this isn't printed: the package takes days to arrive. */
export const COUPON_PRINT_MIN_DAYS = 10;
/** Show "Ends soon, make a new one" this many days before the end. */
export const COUPON_ENDING_DAYS = 21;
/** Public image eBay requires on coded coupons (500x500+, JPEG/PNG). */
export const COUPON_IMAGE_PATH = "/coupon-500.png";

export const RECOMMENDED_COUPON = { percent: 10, minSpend: 25, days: 180 } as const;
export const BUYER_TERMS_URL = "https://www.ebay.com/help/policies/member-behavior-policies/user-agreement?id=4259";

/** eBay: 8-15 letters/digits, at most two dashes. */
export function validCouponCode(c: unknown): c is string {
  return typeof c === "string" && /^[A-Za-z0-9-]{8,15}$/.test(c) && (c.match(/-/g) ?? []).length <= 2 && /[A-Za-z0-9]/.test(c);
}

/** A code the seller typed: upper-cased, spaces dropped; null when it breaks eBay's rules. */
export function cleanCouponCode(c: unknown): string | null {
  if (typeof c !== "string") return null;
  const v = c.replace(/\s+/g, "").toUpperCase();
  return validCouponCode(v) ? v : null;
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

export function validMonths(m: unknown): m is number {
  return typeof m === "number" && Number.isInteger(m) && m >= 1 && m <= 12;
}

/**
 * createItemPromotion body for a private coded coupon (one use per buyer).
 * eBay requires promotionImageUrl and maxDiscountAmount on coded coupons;
 * the budget caps total discounts (eBay pauses the coupon near it).
 */
export function buildCouponPromotion(c: { code: string; percent: number; minSpend: number; start: Date; days?: number; imageUrl: string; maxOff?: number }) {
  const end = new Date(c.start.getTime() + (c.days ?? RECOMMENDED_COUPON.days) * 86_400_000);
  // "No minimum" is sent as $1: eBay's examples always carry a minAmount.
  const spec = { minAmount: { value: Math.max(c.minSpend, 1).toFixed(2), currency: "USD" } };
  return {
    name: "Listflow - thank-you coupon",
    description: `${c.percent}% off your next order`.slice(0, 50),
    marketplaceId: "EBAY_US",
    promotionStatus: "SCHEDULED",
    promotionType: "CODED_COUPON",
    promotionImageUrl: c.imageUrl,
    startDate: c.start.toISOString(),
    endDate: end.toISOString(),
    budget: { value: COUPON_BUDGET.toFixed(2), currency: "USD" },
    couponConfiguration: { couponCode: c.code, couponType: "PRIVATE_SINGLE_SELLER_COUPON", maxCouponRedemptionPerUser: 1 },
    inventoryCriterion: { inventoryCriterionType: "INVENTORY_ANY" },
    discountRules: [{
      discountSpecification: spec,
      discountBenefit: { percentageOffOrder: String(c.percent) },
      maxDiscountAmount: { value: (c.maxOff ?? COUPON_MAX_OFF).toFixed(2), currency: "USD" },
      ruleOrder: 1,
    }],
  };
}

/** Days from `months` (30.4 days each, rounded). */
export function monthsToDays(months: number): number {
  return Math.round(months * 30.4);
}

/** The promotion id from eBay's Location header (".../item_promotion/<id>"). */
export function promotionIdFromLocation(loc: unknown): string | null {
  if (typeof loc !== "string") return null;
  const id = loc.split("?")[0].split("/").filter(Boolean).pop() ?? "";
  return /^[A-Za-z0-9@_.-]{1,80}$/.test(id) ? id : null;
}

export type CouponState = "active" | "ending" | "expired";

/** The saved coupon (expired ones too) with its state and whether cards should print it. */
export function couponStatus(v: unknown, now = Date.now()): { coupon: RepeatCoupon | null; state: CouponState | null; daysLeft: number; printable: boolean } {
  const c = parseRepeatCoupon(v, Number.NEGATIVE_INFINITY);
  if (!c) return { coupon: null, state: null, daysLeft: 0, printable: false };
  const daysLeft = Math.ceil((Date.parse(c.endDate) - now) / 86_400_000);
  const state: CouponState = daysLeft <= 0 ? "expired" : daysLeft <= COUPON_ENDING_DAYS ? "ending" : "active";
  return { coupon: c, state, daysLeft: Math.max(0, daysLeft), printable: daysLeft > COUPON_PRINT_MIN_DAYS };
}

/**
 * Plain warning when a coupon could cost too much: what's kept after eBay
 * fees on the smallest order it works on (a $10 order when there's no
 * minimum). Same "under $8 kept is never good" line as the offer advisor.
 */
export function couponWarning(percent: number, minSpend: number, feePercent = 13.6): string | null {
  const order = minSpend > 0 ? minSpend : 10;
  const off = Math.min(order * percent / 100, COUPON_MAX_OFF);
  const keep = (order - off) * (1 - feePercent / 100) - (order - off > 10 ? 0.4 : 0.3);
  if (keep < 8) return `On a $${order} order you'd keep only about $${keep.toFixed(2)} after eBay fees. A minimum order of $25 or more is safer.`;
  if (minSpend === 0 && percent >= 15) return `With no minimum, a cheap item sells at ${percent}% off. A minimum order of $25 is safer.`;
  return null;
}

export function parseRepeatCoupon(v: unknown, now = Date.now()): RepeatCoupon | null {
  const o = (v && typeof v === "object" ? v : null) as Partial<RepeatCoupon> | null;
  if (!o || !validCouponCode(o.code) || typeof o.percent !== "number" || typeof o.endDate !== "string") return null;
  if (Date.parse(o.endDate) <= now) return null;
  return {
    code: o.code, percent: o.percent, minSpend: typeof o.minSpend === "number" ? o.minSpend : 0, endDate: o.endDate, viaListflow: o.viaListflow === true,
    ...(typeof o.promotionId === "string" && o.promotionId ? { promotionId: o.promotionId } : {}),
    ...(typeof o.maxOff === "number" && o.maxOff > 0 ? { maxOff: o.maxOff } : {}),
  };
}

/** The lines printed on the slip (terms must be visible, per eBay). */
export function couponSlipLines(c: RepeatCoupon): { headline: string; terms: string } {
  const until = new Date(c.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return {
    headline: `Thank you! ${c.percent}% off your next order from our eBay store with code ${c.code}`,
    terms: `Use at checkout on eBay${c.minSpend > 0 ? ` on orders of $${c.minSpend.toFixed(2)} or more` : ""}.${c.maxOff ? ` Up to $${c.maxOff} off.` : ""} One use per buyer. Expires ${until}. Can't be combined with other discounts. eBay buyer terms: ebay.com/help/policies`,
  };
}
