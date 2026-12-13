// "House prices": what THIS seller asks for items like this one, from their
// own listings (live, ended, sold) and the prices they typed on recent
// drafts. Pure. Own data only (never eBay comps), so it is safe under the
// eBay API License (§9.5) and matches how the seller actually prices.
//
// Why (Dec 13, 2026 data): Sel changed the suggested price on 16 of 24
// reviewed items; the suggestion came from other sellers' asking prices.
import { similarity, MIN_SCORE, type OwnSale } from "@/lib/own-sales-pricing";

export interface HouseListing {
  title: string;
  brand: string | null;
  itemType: string | null;
  size: string | null;
  price: number;
  /** When it went live (or was made); null = unknown. */
  listedAt: string | null;
  /** Made in Listflow (its price was set/confirmed by the seller recently). */
  madeHere: boolean;
}

export interface HouseQuery {
  title: string;
  brand: string;
  itemType: string;
  size: string;
  condition?: string | null;
}

export interface HouseSummary {
  /** "similar" = brand/words match; "kind" = every listing of this kind of item. */
  basis: "similar" | "kind";
  count: number;
  low: number;
  high: number;
  median: number;
  /** Plain words, e.g. "T-shirts". */
  kindLabel?: string;
}

/** Similar listings needed before their middle price is used. */
export const MIN_HOUSE_SIMILAR = 3;
/** Listings of the same kind needed for a kind-wide price. */
export const MIN_HOUSE_KIND = 8;
/** Prefer listings at most this old when there are enough of them. */
export const RECENT_DAYS = 120;
/** Recent Listflow listings of a kind needed to use only them for the kind price. */
export const MIN_HOUSE_KIND_RECENT = 5;
/** Without a brand, more shared words are needed to call a listing "similar". */
export const MIN_SCORE_NO_BRAND = 5.5;
const MAX_USED = 15;

// Coarse kind of garment, so the AI's "T-Shirt" matches imported eBay
// category names like "T-Shirts". Order matters (first hit wins).
const KINDS: Array<[RegExp, string, string]> = [
  [/\b(hoodie|sweatshirt|crewneck|pullover)s?\b/i, "hoodie", "hoodies & sweatshirts"],
  [/\b(coat|jacket|vest|parka|windbreaker|bomber|anorak|blazer|outerwear)s?\b/i, "jacket", "coats & jackets"],
  [/\bjeans?\b|\bdenim pants\b/i, "jeans", "jeans"],
  [/\bshorts?\b/i, "shorts", "shorts"],
  [/\b(pants|trousers|chinos|joggers|cargos?|slacks|overalls)\b/i, "pants", "pants"],
  [/\bpolos?\b/i, "polo", "polos"],
  [/\b(button[- ]?(down|up)|dress shirt|flannel|camp shirt|hawaiian|western shirt|casual button)/i, "buttonshirt", "button-up shirts"],
  [/\b(sweater|cardigan|knit)s?\b/i, "sweater", "sweaters"],
  [/\bjerseys?\b/i, "jersey", "jerseys"],
  [/\b(t-?shirts?|tees?|tank tops?|tanks?)\b/i, "tee", "T-shirts"],
  [/\b(dress|skirt)e?s?\b/i, "dress", "dresses & skirts"],
  [/\b(bag|handbag|purse|backpack|tote|wallet)s?\b/i, "bag", "bags"],
  [/\b(hat|cap|beanie)s?\b/i, "hat", "hats"],
  [/\b(shoe|sneaker|boot|sandal)s?\b/i, "shoes", "shoes"],
];

export function garmentKind(itemType: string | null | undefined, title?: string | null): string | null {
  for (const s of [itemType, title]) {
    if (!s) continue;
    for (const [re, kind] of KINDS) if (re.test(s)) return kind;
  }
  return null;
}

function kindLabel(kind: string): string {
  return KINDS.find(([, k]) => k === kind)?.[2] ?? kind;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function summarize(basis: HouseSummary["basis"], prices: number[], kind?: string): HouseSummary {
  const s = [...prices].sort((a, b) => a - b);
  return { basis, count: s.length, low: s[0], high: s[s.length - 1], median: Math.round(median(s) * 100) / 100, ...(kind ? { kindLabel: kindLabel(kind) } : {}) };
}

function isRecent(l: HouseListing, now: number): boolean {
  const t = l.listedAt ? Date.parse(l.listedAt) : NaN;
  return Number.isFinite(t) && now - t <= RECENT_DAYS * 86_400_000;
}

/** Use the recent ones when there are enough, else all of them. */
function preferRecent(ls: HouseListing[], min: number, now: number): HouseListing[] {
  const recent = ls.filter((l) => isRecent(l, now));
  return recent.length >= min ? recent : ls;
}

/** Brands that say nothing about the price (blank-shirt makers, no brand). */
const GENERIC_BRANDS = /^(|unbranded|unknown|n\/?a|none|no brand|gildan|hanes|fruit of the loom|jerzees|anvil|delta|tultex|port (&|and) company|next level|bella ?\+? ?canvas|comfort colors|alstyle|oneita|screen stars|xxx)$/i;
export function isGenericBrand(brand: string | null | undefined): boolean {
  return GENERIC_BRANDS.test((brand ?? "").trim());
}

/**
 * The seller's own price for items like this one.
 * - "similar": 3+ of their listings with the same brand (or same kind + shared
 *   words when there's no brand), middle price, recent ones preferred.
 * - "kind": 8+ listings of the same kind of item (used only when nothing
 *   similar exists; see decidePrice for when it wins over eBay comps).
 */
export function houseSummary(q: HouseQuery, listings: HouseListing[], now = Date.now()): { similar: HouseSummary | null; kind: HouseSummary | null } {
  const qKind = garmentKind(q.itemType, q.title);
  const usable = listings.filter((l) => Number.isFinite(l.price) && l.price > 0);
  // Same coarse kind on both sides so "T-Shirt" matches "T-Shirts".
  const asSale = (l: HouseListing): OwnSale => ({ listingId: "", title: l.title, price: l.price, soldAt: "", listedAt: l.listedAt, brand: isGenericBrand(l.brand) ? null : l.brand, itemType: garmentKind(l.itemType, l.title), size: l.size });
  const query = { title: q.title, brand: isGenericBrand(q.brand) ? "" : q.brand, itemType: qKind ?? "", size: q.size };
  const scored = usable
    .map((l) => ({ l, score: similarity(query, asSale(l)), kind: garmentKind(l.itemType, l.title) }))
    // A different kind of item is never "similar" (a Carhartt jacket vs tee).
    .filter((x) => x.score >= (query.brand ? MIN_SCORE : MIN_SCORE_NO_BRAND) && (!qKind || !x.kind || x.kind === qKind));
  let similar: HouseSummary | null = null;
  if (scored.length >= MIN_HOUSE_SIMILAR) {
    const pool = preferRecent(scored.map((x) => x.l), MIN_HOUSE_SIMILAR, now);
    // Prices the seller set in Listflow lately reflect their current pricing.
    const madeHere = pool.filter((l) => l.madeHere);
    const use = (madeHere.length >= MIN_HOUSE_SIMILAR ? madeHere : pool).slice(0, MAX_USED * 4);
    const best = scored.filter((x) => use.includes(x.l)).sort((a, b) => b.score - a.score).slice(0, MAX_USED).map((x) => x.l.price);
    similar = summarize("similar", best);
  }
  let kind: HouseSummary | null = null;
  if (qKind) {
    const same = usable.filter((l) => garmentKind(l.itemType, l.title) === qKind);
    if (same.length >= MIN_HOUSE_KIND) {
      // What the seller prices this kind at in Listflow lately wins (it is
      // their current "house rule", e.g. tees $22.49, jackets $79.99).
      const lately = same.filter((l) => l.madeHere && isRecent(l, now));
      const pool = lately.length >= MIN_HOUSE_KIND_RECENT ? lately : preferRecent(same, MIN_HOUSE_KIND, now);
      kind = summarize("kind", pool.map((l) => l.price), qKind);
      kind.count = same.length;
    }
  }
  return { similar, kind };
}
