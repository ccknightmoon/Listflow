// Speed plan P1-6: price autopilot v1 (pure).
// 1. The seller's OWN sold history (real sold prices, >= 2 similar sales)
// 2. else the seller's own similar listings (house prices, Dec 13 2026)
// 3. else eBay comps when the brand matters (or the item is new with tags)
// 4. else the seller's usual price for this kind of item
// 5. else eBay comps, else the built-in estimate.
// Except when eBay's middle asking price is 2.5x+ the seller's usual price:
// then the item is special (a rare band tee, not "a T-shirt") and the
// suggestion starts from eBay's middle, flagged for a look (Dec 26, 2026).
// Every item gets a Best Offer floor at Sel's % (default 80) of the price,
// never under the item's cost. Guardrail: an own-history price more than
// 25% under today's comps is flagged (never auto-listed without a look).
import type { PriceSuggestion } from "@/lib/pricing";
import type { OwnSummary } from "@/lib/own-sales-pricing";
import type { HouseSummary } from "@/lib/house-prices";
import { moneyText, parseMoneyText } from "@/lib/offer-floor";

/** own = own sales; house = own similar listings; kind = own listings of this kind; comps = eBay listings. */
export type PriceSource = "own" | "house" | "kind" | "comps" | "estimate";

export interface AutopilotPrice extends PriceSuggestion {
  priceSource?: PriceSource;
  /** "From your 3 sales ($25–$32)" / "From 14 eBay listings" */
  priceSourceLabel?: string;
  /** Set when the price needs a look before listing (guardrail). */
  priceWarning?: string;
  ownCount?: number;
  /** Similar own listings behind a "house" price. */
  houseCount?: number;
}

/** The seller's own listing prices (src/lib/house-prices.ts). */
export interface HouseInput {
  similar: HouseSummary | null;
  kind: HouseSummary | null;
  /** Brand says something about the price (not blank-shirt / no brand). */
  brandMatters: boolean;
  /** New with tags: own (mostly used) listings undersell it; comps first. */
  isNew?: boolean;
}

export const MIN_OWN_SALES = 2;
/** An own-history price this far under the comps is flagged. */
export const UNDER_COMPS_FLAG = 0.25;

/**
 * eBay's middle this many times the seller's own price = not their usual item.
 * From Sel's 82 priced items (Dec 13-24, 2026): 2.5x caught the Hendrix,
 * Slayer and Fred Babb tees Sel raised by hand and changed no price Sel kept
 * (the next one, a Polo they left at $23.99, was 2.1x).
 */
export const FAR_OVER_USUAL = 2.5;
/** eBay listings needed before their middle can overrule the seller's own price. */
export const MIN_COMPS_TO_OVERRULE = 5;

/** 28 -> 27.99, 27.4 -> 26.99, 0.5 -> 0.99 */
export function toNinetyNine(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return 0;
  const r = Math.round(x);
  return r < 1 ? 0.99 : Math.round((r - 0.01) * 100) / 100;
}

/**
 * Best Offer floor at `pct`% of the price (rounded down to .99 from $5 up),
 * never under `cost`, always at least $0.99 and under the price. null = none fits.
 */
export function floorFromPercent(price: number | null | undefined, pct: number, cost?: number | null): number | null {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0.99) return null;
  const raw = (price * Math.min(95, Math.max(50, pct))) / 100;
  let f = raw >= 5 ? Math.floor(raw) - 0.01 : Math.round(raw * 100) / 100;
  if (typeof cost === "number" && Number.isFinite(cost) && cost > f) f = Math.round(cost * 100) / 100;
  if (f < 0.99 || f >= price) return null;
  return Math.round(f * 100) / 100;
}

/**
 * The lowest offer after the price changed on a card where the seller hasn't
 * typed a lowest offer (Dec 23, 2026: raising a price used to keep the old
 * one). Same % of the new price. "" (no offers) stays "", and a price that
 * can't be read yet leaves it alone.
 */
export function followFloor(o: { price: string; floor: string; pct: number | null | undefined; cost?: number | null }): string {
  if (!o.floor.trim() || !o.pct) return o.floor;
  const next = floorFromPercent(parseMoneyText(o.price), o.pct, o.cost);
  return next === null ? o.floor : moneyText(next);
}

/** The % of the price a saved lowest offer is (null = no offers, or it makes no sense). */
export function floorPercentOf(price: number | null | undefined, floor: number | null | undefined): number | null {
  if (!price || !floor || floor >= price) return null;
  return (floor / price) * 100;
}

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** Combine eBay comps with the seller's own sales into one suggestion. */
export function decidePrice(comps: PriceSuggestion | null, own: OwnSummary | null, house?: HouseInput | null): AutopilotPrice {
  const compsOk = !!comps && !comps.noData && comps.suggestedPrice > 0;
  /** eBay's middle asking price instead of the seller's usual one, when it's far above it. */
  const farOverUsual = (usual: number): AutopilotPrice | null => {
    if (!compsOk || comps!.comparableActiveCount < MIN_COMPS_TO_OVERRULE || comps!.avgSold < usual * FAR_OVER_USUAL) return null;
    const price = toNinetyNine(comps!.avgSold);
    return {
      ...comps!, suggestedPrice: price, listPrice: price, floorPrice: undefined,
      priceSource: "comps", priceSourceLabel: `Middle of ${comps!.comparableActiveCount} eBay listings`,
      priceWarning: `eBay sellers ask about ${money(comps!.avgSold)} for items like this, far over your usual ${money(usual)}. Check the price.`,
    };
  };
  if (own && own.count >= MIN_OWN_SALES && own.median > 0) {
    const price = toNinetyNine(own.median);
    const special = farOverUsual(price);
    if (special) return special;
    const label = `From your ${own.count} sales (${own.low === own.high ? money(own.low) : `${money(Math.round(own.low))}–${money(Math.round(own.high))}`})`;
    const base: PriceSuggestion = comps ?? { suggestedPrice: 0, avgSold: 0, activeRangeLow: 0, activeRangeHigh: 0, sellOdds: "Medium", comparableSoldCount: 0, comparableActiveCount: 0 };
    const out: AutopilotPrice = {
      ...base,
      suggestedPrice: price,
      listPrice: price,
      floorPrice: undefined,
      comparableSoldCount: own.count,
      sellOdds: own.count >= 4 ? "High" : base.sellOdds === "Low" ? "Medium" : base.sellOdds,
      priceSource: "own",
      priceSourceLabel: label,
      ownCount: own.count,
      noData: undefined,
    };
    delete out.noData;
    if (compsOk && price < comps!.suggestedPrice * (1 - UNDER_COMPS_FLAG)) {
      out.priceWarning = `Your past sales (${money(price)}) are more than 25% under today's eBay prices (${money(comps!.suggestedPrice)}) — check the price.`;
    }
    return out;
  }
  const base: PriceSuggestion = comps ?? { suggestedPrice: 0, avgSold: 0, activeRangeLow: 0, activeRangeHigh: 0, sellOdds: "Medium", comparableSoldCount: 0, comparableActiveCount: 0 };
  const fromHouse = (h: HouseSummary, source: "house" | "kind", label: string): AutopilotPrice => {
    const price = toNinetyNine(h.median);
    const special = farOverUsual(price);
    if (special) return special;
    const out: AutopilotPrice = { ...base, suggestedPrice: price, listPrice: price, floorPrice: undefined, priceSource: source, priceSourceLabel: label, ...(source === "house" ? { houseCount: h.count } : {}) };
    delete out.noData;
    if (compsOk && price < comps!.suggestedPrice * (1 - UNDER_COMPS_FLAG)) {
      out.priceWarning = `Your usual price (${money(price)}) is more than 25% under today's eBay prices (${money(comps!.suggestedPrice)}) — check the price.`;
    }
    return out;
  };
  const range = (h: HouseSummary) => (h.low === h.high ? money(h.low) : `${money(Math.round(h.low))}–${money(Math.round(h.high))}`);
  // 2. Your own similar listings (what you ask for items like this).
  // A few similar listings with wildly different prices is a weak signal: eBay comps win then.
  const weak = (h: HouseSummary) => h.count < 5 && h.low > 0 && h.high / h.low > 2.5;
  if (house?.similar && house.similar.count > 0 && house.similar.median > 0 && !(house.isNew && compsOk) && !(compsOk && weak(house.similar))) {
    return fromHouse(house.similar, "house", `From your ${house.similar.count} similar listings (${range(house.similar)})`);
  }
  // 3. A brand you have no listings for: eBay's prices for that brand beat a kind-wide average.
  const kindOk = !!house?.kind && house.kind.count > 0 && house.kind.median > 0;
  if (compsOk && (!kindOk || house!.brandMatters || house!.isNew)) {
    return { ...comps!, priceSource: "comps", priceSourceLabel: `From ${comps!.comparableActiveCount} eBay listing${comps!.comparableActiveCount === 1 ? "" : "s"}` };
  }
  // 4. Your usual price for this kind of item.
  if (kindOk) {
    return fromHouse(house!.kind!, "kind", `Your usual ${house!.kind!.kindLabel ?? "price"} price (${house!.kind!.count} listings)`);
  }
  if (compsOk) {
    return { ...comps!, priceSource: "comps", priceSourceLabel: `From ${comps!.comparableActiveCount} eBay listing${comps!.comparableActiveCount === 1 ? "" : "s"}` };
  }
  return { ...(comps ?? { suggestedPrice: 0, avgSold: 0, activeRangeLow: 0, activeRangeHigh: 0, sellOdds: "Low", comparableSoldCount: 0, comparableActiveCount: 0, noData: true }), priceSource: "estimate" };
}

/**
 * Floor after a price change. Unchanged while it's still under the new
 * price; otherwise moved down keeping the same % of price it had (so a price
 * drop never leaves a floor at or above the price, which eBay refuses at the
 * next List/Update). null = no Best Offer (no valid floor fits).
 */
export function floorForNewPrice(newPrice: number, oldPrice: number | null | undefined, floor: number | null | undefined, cost?: number | null): number | null {
  if (floor == null || !Number.isFinite(floor)) return null;
  if (Math.round(floor * 100) < Math.round(newPrice * 100)) return floor;
  const pct = typeof oldPrice === "number" && oldPrice > 0 && floor < oldPrice ? (floor / oldPrice) * 100 : 80;
  return floorFromPercent(newPrice, pct, cost);
}
