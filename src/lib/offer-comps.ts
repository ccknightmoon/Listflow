// Offer advisor (Dec 17, 2026; plan doc claude.ai/artifact/WuJfun7E84TdqBA7fwF4fJ).
// Compares a Best Offer's item with the seller's OWN past sales, under strict
// written rules, so the comparison never becomes a "random blob". Own sales
// only: never other sellers' eBay prices (eBay API License §9.5). Pure.
//
// Levels (strictest first):
//  - "item"      same item: same real brand + same kind + same size group +
//                2+ shared distinctive words (line, model, team, print...).
//                No real brand: same kind + 3+ distinctive words, and the
//                past sale has no real brand either. Needs 2 sales (1 sale is
//                returned as `single`, shown but never used for advice).
//  - "brandKind" same real brand + same kind + same men's/women's/kids. Size
//                only counts where it changes the price (3XL+, plus, waist
//                sizes). Needs 3 sales.
//  - Same kind only is never a comparison (kindLine is an info line, unbranded
//    items only, 5+ sales). Same brand but a different kind never counts.
// Everywhere: new-with-tags is never compared with used, lots/refunds/the
// item itself are left out, one row per listing, last 12 months only, older
// approximate prices only fill "item". Too-spread prices = nothing shown.
import { garmentKind, isGenericBrand } from "@/lib/house-prices";

export interface CompSale {
  listingId: string;
  title: string;
  /** Per-item price the buyer paid (no shipping/tax). */
  price: number;
  soldAt: string;
  brand: string | null;
  itemType: string | null;
  size: string | null;
  condition?: string | null;
  /** Older sale where only the listing price is known. */
  approx?: boolean;
  refunded?: boolean;
  isLot?: boolean;
  thumbnail?: string | null;
}

export interface CompQuery {
  itemId: string;
  title: string;
  brand: string | null;
  itemType: string | null;
  size: string | null;
  condition?: string | null;
}

export type CompTier = "item" | "brandKind";
export type CompConfidence = "sure" | "rough";

export interface CompMatch extends CompSale {
  tier: CompTier;
  /** Plain words, e.g. ["same brand: Carhartt", "same kind: jacket", "words: detroit, duck"]. */
  reasons: string[];
}

export interface NearMiss {
  listingId: string;
  title: string;
  price: number;
  soldAt: string;
  why: string;
}

export interface CompSummary {
  count: number;
  low: number;
  high: number;
  median: number;
  /** Middle half of prices, only with 5+ sales. */
  p25?: number;
  p75?: number;
}

export interface OfferComps {
  tier: CompTier | null;
  confidence: CompConfidence | null;
  summary: CompSummary | null;
  /** Sales used for the numbers (newest first). Empty when nothing is shown. */
  matches: CompMatch[];
  /** Exactly one same-item sale: shown as "You sold one like this", never used for advice. */
  single: CompMatch | null;
  /** Why nothing is shown, in plain words (null when something is). */
  emptyReason: string | null;
  /** Plain label of the rule, e.g. "Carhartt · coats & jackets · last 12 months". */
  ruleLabel: string | null;
  /** Unbranded items only: "your usual price for this kind", never advice. */
  kindLine: (CompSummary & { kindLabel: string }) | null;
  nearMisses: NearMiss[];
}

export const MIN_ITEM_SALES = 2;
export const MIN_BRAND_KIND_SALES = 3;
export const MIN_KIND_LINE_SALES = 5;
export const WINDOW_DAYS = 365;
const DAY_MS = 86_400_000;

const STOP = new Set([
  "the", "and", "for", "with", "mens", "men", "womens", "women", "ladies", "size", "used", "pre", "owned", "of", "in", "on", "by", "a", "an", "to", "nwt", "tags",
  // filler that says nothing about which item it is
  "vintage", "retro", "rare", "nice", "great", "cool", "graphic", "print", "printed", "logo", "cotton", "single", "stitch", "made", "usa", "y2k", "90s", "80s", "70s", "00s", "2000s",
  "tee", "tees", "tshirt", "shirt", "shirts", "top", "short", "long", "sleeve", "sleeves", "crew", "neck", "crewneck", "pullover", "hoodie", "hooded", "sweatshirt", "jacket", "coat",
  "jeans", "denim", "pants", "shorts", "polo", "sweater", "button", "down", "up", "dress", "skirt", "hat", "cap", "bag", "adult", "unisex", "casual", "classic", "style", "fit",
  "regular", "relaxed", "slim", "big", "tall", "plus", "heavyweight", "lightweight", "soft", "worn", "faded", "distressed", "oversized", "boxy", "streetwear", "spellout", "spell", "out",
  "workwear", "work", "pocket", "pockets", "loose", "original", "outdoors", "outdoor", "utility", "basic", "embroidered", "tall", "heavy", "weight",
  "mad", "engine", "delta", "anvil", "fruit", "loom", "hanes", "gildan", "jerzees", "screen", "stars", "tultex", "oneita", "alstyle", "comic", "movie", "art", "fan", "team",
  "nhl", "nfl", "mlb", "nba", "ncaa", "hockey", "football", "baseball", "basketball", "soccer", "champion", "champions", "championship",
  "punk", "rock", "metal", "hip", "hop", "rap", "country", "ska", "grunge",
  "tour", "concert", "double", "sided", "world", "band", "music", "promo", "event", "tshirts", "sweatshirts", "hoodies", "jackets", "pullovers", "zip", "full", "half", "quarter",
  "army", "military", "combat", "uniform", "camo", "camouflage", "tactical", "cargo", "usgi", "trouser", "trousers", "blouse", "coat", "top", "shell",
  "leather", "canvas", "suede", "fleece", "nylon", "wool", "polyester", "mesh", "knit", "jacquard", "corduroy", "flannel",
  "purse", "handbag", "tote", "shoulder", "crossbody", "wristlet", "pouch", "wallet", "bags",
  "wash", "washed", "light", "dark", "straight", "leg", "frayed", "hem", "bootcut", "skinny", "rise", "mid", "high", "low", "stretch",
  "men", "mens", "sz", "vtg", "authentic", "genuine", "official", "licensed", "brand", "pre", "owned", "preowned", "excellent", "good", "condition",
  // colours
  "black", "white", "blue", "navy", "red", "green", "grey", "gray", "heather", "brown", "tan", "beige", "cream", "pink", "purple", "yellow", "orange", "olive", "maroon", "multicolor", "multi", "color",
  // sizes
  "xs", "xxs", "sm", "md", "lg", "xl", "xxl", "xxxl", "2xl", "3xl", "4xl", "5xl", "small", "medium", "large", "youth", "kids", "boys", "girls",
]);

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** A real brand, normalized ("Harley-Davidson" = "harley davidson"); null for blanks/generic. */
export function realBrand(brand: string | null | undefined): string | null {
  if (!brand || isGenericBrand(brand)) return null;
  const b = norm(brand);
  // "Vintage", "Handmade", "Other" etc. aren't brands.
  if (!b || NOT_BRANDS.has(b) || b.split(" ").every((w) => STOP.has(w))) return null;
  return b;
}
const NOT_BRANDS = new Set(["vintage", "vtg", "handmade", "homemade", "custom", "other", "generic", "unknown brand", "no name", "not branded", "na", "none", "assorted", "various"]);

/** "old" = 90s and earlier (vintage era), "y2k" = 2000s; null = not said (treated as modern). */
export function eraOf(title: string): "old" | "y2k" | null {
  const t = norm(title);
  if (/\b(19[4-9]\d|19[4-9]0s|[4-9]0s|single stitch)\b/.test(t)) return "old";
  if (/\b(y2k|200\d|2000s|00s)\b/.test(t)) return "y2k";
  return null;
}

/** Words that tell items apart (team, band, model, print), minus filler, kind, colour, size and brand words. */
export function distinctiveWords(title: string, brand: string | null): Set<string> {
  const brandWords = new Set(norm(brand).split(" ").filter(Boolean));
  const out = new Set<string>();
  for (const w of norm(title).split(" ")) {
    if (!w || STOP.has(w) || brandWords.has(w)) continue;
    if (/^\d{1,2}$/.test(w)) continue; // sizes/waists like 32, 34
    if (/^\d{1,2}x\d{1,2}$/.test(w)) continue; // 32x30
    if (w.length < 3 && !/\d/.test(w)) continue;
    out.add(w.endsWith("s") && w.length > 4 && !w.endsWith("ss") ? w.slice(0, -1) : w);
  }
  return out;
}

export type SizeBand = "kids" | "s" | "ml" | "xl" | "2xl" | "big" | "tall" | `w${number}`;

/** Coarse size group. "big" = 3XL and up or plus sizes; jeans/pants waists as w30, w32... */
export function sizeBand(size: string | null | undefined, kind: string | null): SizeBand | null {
  const s = norm(size);
  if (!s) return null;
  if (/\b(youth|kids?|boys?|girls?|toddler|infant|baby|\d+t)\b/.test(s)) return "kids";
  if (kind === "jeans" || kind === "pants" || kind === "shorts") {
    const w = s.match(/\b(?:w\s?)?(\d{2})(?:\s?x\s?\d{2})?\b/);
    if (w) { const n = Number(w[1]); if (n >= 22 && n <= 60) return `w${n}`; }
  }
  if (/\b(plus|[3-9]x|[3-9]xl|xxxx?l|[3-9]xlt|big tall)\b/.test(s)) return "big";
  if (/\b(lt|xlt|2xlt|xxlt|tall|lg tall|large tall)\b/.test(s)) return "tall";
  if (/\b(2xl|xxl|2x)\b/.test(s)) return "2xl";
  if (/\b(xl|x large|extra large)\b/.test(s)) return "xl";
  if (/\b(m|l|medium|large|md|lg)\b/.test(s)) return "ml";
  if (/\b(xs|xxs|s|small|sm)\b/.test(s)) return "s";
  return null;
}

/** Whether size changes the price for this item: 3XL+/plus, or a waist size. */
function sizeMatters(band: SizeBand | null): boolean {
  return band === "big" || (band != null && band.startsWith("w"));
}

export type Gender = "m" | "w" | "k";
export function genderOf(title: string, size?: string | null): Gender | null {
  const t = norm(`${title} ${size ?? ""}`);
  if (/\b(youth|kids?|boys?|girls?|toddler|infant|baby)\b/.test(t)) return "k";
  if (/\b(womens|women|ladies|lady|juniors?|misses)\b/.test(t)) return "w";
  if (/\b(mens|men)\b/.test(t)) return "m";
  return null;
}

export function conditionClass(condition: string | null | undefined, title?: string): "new" | "used" | null {
  const c = norm(condition);
  if (/\bnwt\b|new with tags/.test(norm(title))) return "new";
  if (!c) return null;
  if (/\b(new with tags|new without tags|new with defects|brand new|nwt|nwot)\b/.test(c) || c === "new") return "new";
  return "used";
}

const LOT_RE = /^\s*(lot|bundle)\b|\blot of \d|\bbundle of \d/i;

interface Prepped {
  brand: string | null;
  kind: string | null;
  band: SizeBand | null;
  gender: Gender | null;
  cond: "new" | "used" | null;
  era: "old" | "y2k" | null;
  words: Set<string>;
}

function prep(x: { title: string; brand: string | null; itemType: string | null; size: string | null; condition?: string | null }): Prepped {
  const brand = realBrand(x.brand);
  const kind = garmentKind(x.itemType, x.title);
  return { brand, kind, band: sizeBand(x.size, kind), gender: genderOf(x.title, x.size), cond: conditionClass(x.condition, x.title), era: eraOf(x.title), words: distinctiveWords(x.title, x.brand) };
}

const compatible = <T>(a: T | null, b: T | null) => a == null || b == null || a === b;
/** Kids never match adults, women's never match men's/unlabelled (most unlabelled are men's or unisex). */
const genderOk = (a: Gender | null, b: Gender | null) => (a === "k") === (b === "k") && (a === "w") === (b === "w");

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const r2 = (n: number) => Math.round(n * 100) / 100;
function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Numbers for a set of matched sales. With 5+ sales, a sale above 2x or below
 * half the middle price is dropped. Returns null when prices are too spread
 * (highest over 3x lowest with fewer than 5 sales). Exported so the page can
 * recompute after "Not like this one".
 */
export function summarizeComps<T extends { price: number }>(matches: T[]): { summary: CompSummary; kept: T[] } | null {
  if (!matches.length) return null;
  let kept = matches;
  if (kept.length >= 5) {
    const m = median(kept.map((x) => x.price));
    kept = kept.filter((x) => x.price >= m * 0.5 && x.price <= m * 2);
  }
  const prices = kept.map((x) => x.price).sort((a, b) => a - b);
  if (!prices.length) return null;
  const low = prices[0], high = prices[prices.length - 1];
  if (prices.length < 5 && prices.length > 1 && high > low * 3) return null;
  const summary: CompSummary = { count: prices.length, low: r2(low), high: r2(high), median: r2(median(prices)) };
  if (prices.length >= 5) { summary.p25 = r2(quantile(prices, 0.25)); summary.p75 = r2(quantile(prices, 0.75)); }
  return { summary, kept };
}

/** How sure, from the tier and the numbers. Approximate prices never make it "sure". */
export function confidenceFor(tier: CompTier, kept: Array<{ approx?: boolean }>, s: CompSummary): CompConfidence {
  const real = kept.filter((m) => !m.approx).length;
  if (tier === "item" && real >= 3) return "sure";
  // Tight range: with 5+ sales the middle half, else the whole range.
  const tight = s.p25 != null && s.p75 != null ? s.p75 <= s.p25 * 1.75 : s.high <= s.low * 2;
  if (tier === "brandKind" && real >= 4 && tight) return "sure";
  return "rough";
}

function cap(s: string): string { return s.replace(/\b\w/g, (c) => c.toUpperCase()); }

const KIND_LABELS: Record<string, string> = {
  hoodie: "hoodies & sweatshirts", jacket: "coats & jackets", jeans: "jeans", shorts: "shorts", pants: "pants", polo: "polos", buttonshirt: "button-up shirts",
  sweater: "sweaters", jersey: "jerseys", tee: "T-shirts", dress: "dresses & skirts", bag: "bags", hat: "hats", shoes: "shoes",
};
export const kindLabel = (k: string) => KIND_LABELS[k] ?? k;

/** Which level a past sale reaches for this offer's item, with reasons; or why it missed. */
export function matchTier(q: Prepped, s: Prepped): { tier: CompTier; reasons: string[] } | { tier: null; miss: string | null } {
  if (!q.kind || !s.kind) return { tier: null, miss: null };
  const sameBrand = q.brand != null && q.brand === s.brand;
  if (q.kind !== s.kind) return { tier: null, miss: sameBrand ? `different kind (${kindLabel(s.kind)})` : null };
  if (!compatible(q.cond, s.cond)) return { tier: null, miss: sameBrand ? (q.cond === "new" ? "used, this one is new with tags" : "new with tags, this one is used") : null };
  // 90s-and-older items are never compared with newer ones (a 90s Harley tee isn't a 2015 one).
  if ((q.era === "old") !== (s.era === "old")) return { tier: null, miss: sameBrand ? (q.era === "old" ? "newer item, this one is 90s or older" : "90s or older, this one is newer") : null };
  if (!genderOk(q.gender, s.gender)) return { tier: null, miss: sameBrand ? "different men's/women's/kids" : null };
  const shared = [...q.words].filter((w) => s.words.has(w));
  const bandOk = compatible(q.band, s.band);
  const reasons: string[] = [];
  if (sameBrand) reasons.push(`same brand: ${cap(q.brand!)}`);
  reasons.push(`same kind: ${kindLabel(q.kind)}`);
  if (q.band && s.band && q.band === s.band) reasons.push("same size group");
  if (shared.length) reasons.push(`words: ${shared.slice(0, 4).join(", ")}`);

  if (sameBrand && bandOk && shared.length >= 2) return { tier: "item", reasons };
  if (!q.brand && !s.brand && bandOk && shared.length >= 3) return { tier: "item", reasons };
  if (sameBrand) {
    if (sizeMatters(q.band) && !(s.band && s.band === q.band)) return { tier: null, miss: "different size (size changes the price for this one)" };
    return { tier: "brandKind", reasons };
  }
  return { tier: null, miss: null };
}

/**
 * The comparison for one offer. `sales` = the seller's own sales (real and
 * approximate). Returns everything the card needs, including why nothing is
 * shown when the rules aren't met.
 */
export function offerComps(query: CompQuery, sales: CompSale[], now = Date.now()): OfferComps {
  const q = prep(query);
  const empty = (emptyReason: string, extra: Partial<OfferComps> = {}): OfferComps => ({ tier: null, confidence: null, summary: null, matches: [], single: null, emptyReason, ruleLabel: null, kindLine: null, nearMisses: [], ...extra });
  if (!q.kind) return empty("Can't tell what kind of item this is, so no comparison.");

  // One row per listing (newest), never the item itself, no lots/refunds, last 12 months.
  const latest = new Map<string, CompSale>();
  for (const s of sales) {
    if (!(Number.isFinite(s.price) && s.price > 0)) continue;
    if (s.refunded || s.isLot || LOT_RE.test(s.title)) continue;
    if (s.listingId && s.listingId === query.itemId) continue;
    const t = Date.parse(s.soldAt);
    if (!Number.isFinite(t) || now - t > WINDOW_DAYS * DAY_MS || t > now + DAY_MS) continue;
    const key = s.listingId || `${norm(s.title)}|${s.soldAt}`;
    const prev = latest.get(key);
    if (!prev || Date.parse(prev.soldAt) < t || (prev.approx && !s.approx)) latest.set(key, s);
  }
  const pool = [...latest.values()].sort((a, b) => Date.parse(b.soldAt) - Date.parse(a.soldAt));

  const item: CompMatch[] = [], brandKind: CompMatch[] = [], nearMisses: NearMiss[] = [];
  const kindOnly: CompSale[] = [];
  for (const s of pool) {
    const p = prep(s);
    // Past sale with no brand saved (e.g. an older import): take the offer's
    // brand only when it's a whole-word match in the title and long enough
    // not to hide inside other words ("Lee" in "Sleeve", "Gap").
    if (!p.brand && q.brand && (q.brand.length >= 4 || q.brand.includes(" ")) && ` ${norm(s.title)} `.includes(` ${q.brand} `)) {
      p.brand = q.brand;
      p.words = distinctiveWords(s.title, q.brand);
    }
    const m = matchTier(q, p);
    if (m.tier === "item") item.push({ ...s, tier: "item", reasons: m.reasons });
    else if (m.tier === "brandKind") { if (!s.approx) brandKind.push({ ...s, tier: "brandKind", reasons: m.reasons }); }
    else if (m.tier === null && m.miss && nearMisses.length < 3) nearMisses.push({ listingId: s.listingId, title: s.title, price: s.price, soldAt: s.soldAt, why: m.miss });
    if (!q.brand && !p.brand && p.kind === q.kind && !s.approx && compatible(q.cond, p.cond)) kindOnly.push(s);
  }

  // Approximate (older, listing-price) rows only fill "same item" when real ones are short.
  const itemReal = item.filter((m) => !m.approx);
  const itemUse = itemReal.length >= MIN_ITEM_SALES ? itemReal : item;

  let kindLine: OfferComps["kindLine"] = null;
  if (!q.brand && kindOnly.length >= MIN_KIND_LINE_SALES) {
    const k = summarizeComps(kindOnly);
    if (k) kindLine = { ...k.summary, kindLabel: kindLabel(q.kind) };
  }
  const label = (tier: CompTier) => `${q.brand ? `${cap(q.brand)} · ` : ""}${kindLabel(q.kind!)}${tier === "item" ? " · same item" : ""} · last 12 months`;

  const tryTier = (tier: CompTier, list: CompMatch[], min: number): OfferComps | null => {
    if (list.length < min) return null;
    const r = summarizeComps(list);
    if (!r) return null;
    return { tier, confidence: confidenceFor(tier, r.kept, r.summary), summary: r.summary, matches: r.kept, single: null, emptyReason: null, ruleLabel: label(tier), kindLine, nearMisses };
  };
  const spread = (list: CompMatch[], min: number) => list.length >= min && !summarizeComps(list);

  const a = tryTier("item", itemUse, MIN_ITEM_SALES);
  if (a) return a;
  const b = tryTier("brandKind", brandKind, MIN_BRAND_KIND_SALES);
  if (b) return b;
  const single = item.length === 1 ? item[0] : null;
  const why = spread(itemUse, MIN_ITEM_SALES) || spread(brandKind, MIN_BRAND_KIND_SALES)
    ? "Your past sales like this sold at very different prices, so no comparison."
    : "No past sales like this yet.";
  return empty(why, { single, kindLine, nearMisses });
}
