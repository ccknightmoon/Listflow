// "List it or lot it" (Dec 2026, Sel picked it): cheap items sell better
// and cost less to ship as one lot. Listflow only SUGGESTS lots (ask
// first); the seller taps "Make lot". A lot is a normal draft (the
// "parent") built from the picked drafts (the "pieces"), which stay in the
// database with lot_parent_id set, so every piece keeps its own SKU, bin
// and photos. Split puts them back.
//
// eBay rules this follows:
// - A lot = several items sold together for one price; title + photos must
//   show exactly what's included (we build both from the pieces).
// - Max 24 photos per listing.
// - The SKU / Custom label is seller-only and max 50 characters: the
//   pieces' SKUs go there, never in the title or description.
// - Size is selection-only in clothing categories, so a lot needs one size.

import { measurementLines, type Measurement } from "@/lib/item-specifics";

export const LOT_UNDER_DEFAULT = 10;
export const LOT_UNDER_MAX = 100;
export const LOT_MIN_ITEMS = 2;
export const LOT_MAX_ITEMS = 12;
export const EBAY_MAX_PHOTOS = 24;
export const EBAY_SKU_MAX = 50;
export const EBAY_TITLE_MAX = 80;
/** A lot is priced at 80% of what the pieces would ask alone (the buyer's reason to buy the lot). */
export const LOT_PRICE_FACTOR = 0.8;
export const LOT_FLOOR_FACTOR = 0.8;

export interface LotPiece {
  id: string;
  title?: string | null;
  item_type?: string | null;
  size?: string | null;
  brand?: string | null;
  color?: string | null;
  condition?: string | null;
  flaws?: string | null;
  material?: string | null;
  vintage?: string | null;
  suggested_price?: number | string | null;
  cost_basis?: number | string | null;
  photo_urls?: string[] | null;
  thumbnail_url?: string | null;
  custom_sku?: string | null;
  bin_location?: string | null;
  item_specifics?: unknown;
  store_category_id?: string | null;
  store_category_name?: string | null;
  ebay_listing_id?: string | null;
  lot_parent_id?: string | null;
  /** True when this draft is itself a lot. */
  is_lot?: boolean;
}

/** What the lot remembers about each piece (for the description and packing slip). */
export interface LotItem {
  id: string;
  title: string;
  sku: string | null;
  size: string | null;
  condition: string | null;
  flaws: string | null;
  measurements: Measurement[];
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
const clean = (s: unknown): string => (typeof s === "string" ? s.trim() : "");
const norm = (s: unknown): string => clean(s).toLowerCase().replace(/\s+/g, " ");

/** Speed setting value -> the $ line (0 = off). */
export function parseLotUnder(v: unknown): number {
  const n = num(v);
  if (n == null) return LOT_UNDER_DEFAULT;
  if (n <= 0) return 0;
  return Math.min(LOT_UNDER_MAX, Math.round(n * 100) / 100);
}

/** Would this item probably earn more inside a lot? */
export function isLotCandidate(price: unknown, under: number): boolean {
  const p = num(price);
  return under > 0 && p != null && p > 0 && p < under;
}

/** Items that can go in one lot share a kind and a size. */
export function lotGroupKey(item: { itemType?: string | null; size?: string | null }): string | null {
  const t = norm(item.itemType);
  const s = norm(item.size);
  return t && s ? `${t}|${s}` : null;
}

/**
 * Suggested lots: cheap items grouped by kind + size, 2 to 12 per lot,
 * biggest groups first. Each item is in at most one suggestion.
 */
export function suggestLots<T extends { id: string; price: unknown; itemType?: string | null; size?: string | null }>(items: T[], under: number): T[][] {
  const byKey = new Map<string, T[]>();
  for (const it of items) {
    if (!isLotCandidate(it.price, under)) continue;
    const k = lotGroupKey(it);
    if (!k) continue;
    const list = byKey.get(k) ?? [];
    list.push(it);
    byKey.set(k, list);
  }
  const out: T[][] = [];
  for (const list of byKey.values()) {
    if (list.length < LOT_MIN_ITEMS) continue;
    // Even chunks of at most 12 (13 -> 7 + 6, never 12 + 1).
    const chunks = Math.ceil(list.length / LOT_MAX_ITEMS);
    const per = Math.ceil(list.length / chunks);
    for (let i = 0; i < list.length; i += per) {
      const c = list.slice(i, i + per);
      if (c.length >= LOT_MIN_ITEMS) out.push(c);
    }
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Why these drafts can't become one lot ([] = fine). Plain words for the seller. */
export function lotProblems(pieces: LotPiece[]): string[] {
  const out: string[] = [];
  if (pieces.length < LOT_MIN_ITEMS) out.push(`Pick at least ${LOT_MIN_ITEMS} items.`);
  if (pieces.length > LOT_MAX_ITEMS) out.push(`A lot can have at most ${LOT_MAX_ITEMS} items.`);
  if (pieces.some((p) => p.ebay_listing_id)) out.push("One of these is already on eBay. End it first.");
  if (pieces.some((p) => p.lot_parent_id)) out.push("One of these is already in a lot.");
  if (pieces.some((p) => p.is_lot)) out.push("One of these is a lot itself. Split it first.");
  const kinds = new Set(pieces.map((p) => norm(p.item_type)).filter(Boolean));
  if (kinds.size > 1) out.push("Pick items of the same kind (for example all T-shirts), so eBay files the lot in the right category.");
  const sizes = new Set(pieces.map((p) => norm(p.size)));
  if (sizes.size > 1 || sizes.has("")) out.push("Pick items in the same size. eBay only allows one size per listing.");
  return out;
}

/** Numeric runs: [101,102,103,110] -> "101-103+110". */
function compressRuns(nums: number[]): string {
  const sorted = [...new Set(nums)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j - i >= 2 ? `${sorted[i]}-${sorted[j]}` : sorted.slice(i, j + 1).join("+"));
    i = j + 1;
  }
  return parts.join("+");
}

/**
 * The lot's own SKU (eBay's seller-only Custom label, max 50 characters):
 * every piece's SKU joined with "+". Too long -> numeric runs, then as many
 * as fit + "+N more". The full list always stays in the app.
 */
export function lotSkuField(skus: Array<string | null | undefined>): string | null {
  const list = [...new Set(skus.map(clean).filter(Boolean))];
  if (!list.length) return null;
  const joined = list.join("+");
  if (joined.length <= EBAY_SKU_MAX) return joined;
  if (list.every((s) => /^\d{1,9}$/.test(s))) {
    const runs = compressRuns(list.map(Number));
    if (runs.length <= EBAY_SKU_MAX) return runs;
  }
  let out = "";
  for (let i = 0; i < list.length; i++) {
    const rest = list.length - i - 1;
    const next = (out ? out + "+" : "") + list[i];
    const tail = rest > 0 ? `+${rest} more` : "";
    if ((next + tail).length > EBAY_SKU_MAX) return `${out}+${list.length - i} more`.slice(0, EBAY_SKU_MAX);
    out = next;
  }
  return out;
}

function aspectsOf(p: LotPiece): Record<string, string[]> {
  const s = p.item_specifics as { aspects?: unknown } | null | undefined;
  const a = s && typeof s === "object" ? s.aspects : null;
  if (!a || typeof a !== "object") return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
    if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === "string");
  }
  return out;
}
function measurementsOf(p: LotPiece): Measurement[] {
  const s = p.item_specifics as { measurements?: unknown } | null | undefined;
  const m = s && typeof s === "object" ? s.measurements : null;
  return Array.isArray(m) ? (m.filter((x) => x && typeof x === "object" && typeof (x as Measurement).key === "string" && typeof (x as Measurement).inches === "number") as Measurement[]) : [];
}
function common(values: string[]): string | null {
  const v = values.map(clean);
  return v.length && v[0] && v.every((x) => x.toLowerCase() === v[0].toLowerCase()) ? v[0] : null;
}

const THEMES_FOR_TITLE = ["Band", "Music", "Concert", "Sports", "Movies", "Movie", "TV", "Cartoon", "Anime", "Video Games", "Gaming", "Disney", "Comics", "Superheroes", "Religious", "Cars", "Racing", "Western", "Military", "Hawaiian", "Beach", "Halloween", "Christmas"];

/** The noun for the title: "T-Shirts"; "Coats, Jackets & Vests" -> "Coats & Jackets". */
function kindNoun(itemType: string | null): string {
  const t = clean(itemType);
  if (!t) return "Items";
  if (/coats?, jackets?/i.test(t)) return "Coats & Jackets";
  return t.split(",")[0].trim() || "Items";
}

/** "Lot of 4 Vintage Men's Band T-Shirts Size L" (max 80). */
export function lotTitle(pieces: LotPiece[]): string {
  const n = pieces.length;
  const asp = pieces.map(aspectsOf);
  const vintage = pieces.every((p, i) => /^yes$/i.test(clean(p.vintage)) || asp[i].Vintage?.[0] === "Yes") ? "Vintage" : null;
  const brand = common(pieces.map((p) => clean(p.brand) || asp[pieces.indexOf(p)].Brand?.[0] || ""));
  const dept = common(asp.map((a) => a.Department?.[0] ?? ""));
  const deptWord = dept && /^(men|women)$/i.test(dept) ? `${dept[0].toUpperCase()}${dept.slice(1).toLowerCase()}'s` : null;
  const themeSets = asp.map((a) => new Set((a.Theme ?? []).map((x) => x.toLowerCase())));
  const theme = THEMES_FOR_TITLE.find((t) => themeSets.length > 0 && themeSets.every((s) => s.has(t.toLowerCase()))) ?? null;
  const size = common(pieces.map((p) => clean(p.size)));
  const words = [`Lot of ${n}`, vintage, brand && !/^(unbranded|unknown)$/i.test(brand) ? brand : null, deptWord, theme, kindNoun(pieces[0]?.item_type ?? null), size ? `Size ${size}` : null];
  // Drop the least important words until it fits.
  const dropOrder = [4, 3, 2, 1];
  const parts = [...words];
  let title = parts.filter(Boolean).join(" ");
  for (const i of dropOrder) {
    if (title.length <= EBAY_TITLE_MAX) break;
    parts[i] = null;
    title = parts.filter(Boolean).join(" ");
  }
  return title.slice(0, EBAY_TITLE_MAX).trim();
}

const CONDITION_RANK = ["New with tags", "New without tags", "Excellent used", "Good - minor flaws", "Fair - notable flaws"];
/** The lot is described by its weakest piece. */
export function worstCondition(conditions: Array<string | null | undefined>): string | null {
  let worst = -1;
  let label: string | null = null;
  for (const c of conditions) {
    const i = CONDITION_RANK.indexOf(clean(c));
    if (i > worst) { worst = i; label = CONDITION_RANK[i]; }
    else if (i < 0 && c && worst < 0) label = clean(c) || label;
  }
  return label;
}

const money = (n: number) => Math.round(n * 100) / 100;
/** Price = 80% of the pieces' prices added up, ending in .99; floor = 80% of that. */
export function lotPrice(pieces: LotPiece[]): { price: number | null; floor: number | null } {
  const prices = pieces.map((p) => num(p.suggested_price)).filter((n): n is number => n != null && n > 0);
  if (!prices.length) return { price: null, floor: null };
  const raw = prices.reduce((a, b) => a + b, 0) * LOT_PRICE_FACTOR;
  const price = Math.max(0.99, money(Math.max(1, Math.round(raw)) - 0.01));
  const floor = Math.floor(price * LOT_FLOOR_FACTOR * 100) / 100;
  return { price, floor: floor >= 0.99 && floor < price ? floor : null };
}

/**
 * Up to 24 photos: every piece's first (cover) photo first, then more
 * photos from each piece in turn, so every piece is shown.
 */
export function lotPhotos(pieces: LotPiece[], max = EBAY_MAX_PHOTOS): string[] {
  const lists = pieces.map((p) => (p.photo_urls ?? []).filter((u): u is string => typeof u === "string" && !!u));
  const out: string[] = [];
  const seen = new Set<string>();
  for (let round = 0; out.length < max; round++) {
    let added = false;
    for (const l of lists) {
      const u = l[round];
      if (u && !seen.has(u) && out.length < max) { out.push(u); seen.add(u); added = true; }
    }
    if (!added && lists.every((l) => l.length <= round)) break;
  }
  return out;
}

/** Item specifics shared by every piece (Brand "Assorted" / Color "Multicolor" when they differ). */
export function lotSpecifics(pieces: LotPiece[]): { aspects: Record<string, string[]>; categoryId?: string; categoryPath?: string; measurements: Measurement[] } {
  const asp = pieces.map(aspectsOf);
  const keys = new Set(asp.flatMap((a) => Object.keys(a)));
  const aspects: Record<string, string[]> = {};
  for (const k of keys) {
    const first = JSON.stringify(asp[0]?.[k] ?? null);
    if (asp.every((a) => JSON.stringify(a[k] ?? null) === first) && asp[0]?.[k]?.length) aspects[k] = asp[0][k];
  }
  if (!aspects.Brand && asp.some((a) => a.Brand?.length)) aspects.Brand = ["Assorted"];
  if (!aspects.Color && asp.some((a) => a.Color?.length)) aspects.Color = ["Multicolor"];
  const themeSets = asp.map((a) => a.Theme ?? []);
  const sharedThemes = (themeSets[0] ?? []).filter((t) => themeSets.every((s) => s.includes(t)));
  if (sharedThemes.length) aspects.Theme = sharedThemes;
  const spec0 = pieces[0]?.item_specifics as { categoryId?: unknown; categoryPath?: unknown } | null | undefined;
  const out: { aspects: Record<string, string[]>; categoryId?: string; categoryPath?: string; measurements: Measurement[] } = { aspects, measurements: [] };
  if (spec0 && typeof spec0.categoryId === "string") out.categoryId = spec0.categoryId;
  if (spec0 && typeof spec0.categoryPath === "string") out.categoryPath = spec0.categoryPath;
  return out;
}

export function lotItemsSnapshot(pieces: LotPiece[]): LotItem[] {
  return pieces.map((p) => ({
    id: p.id,
    title: clean(p.title) || "Item",
    sku: clean(p.custom_sku) || null,
    size: clean(p.size) || null,
    condition: clean(p.condition) || null,
    flaws: clean(p.flaws) || null,
    measurements: measurementsOf(p),
  }));
}

/** The lot items stored on a draft (defensive: it's jsonb). */
export function parseLotItems(v: unknown): LotItem[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x) => x && typeof x === "object" && typeof (x as LotItem).id === "string")
    .map((x) => {
      const o = x as Record<string, unknown>;
      return {
        id: String(o.id),
        title: clean(o.title) || "Item",
        sku: clean(o.sku) || null,
        size: clean(o.size) || null,
        condition: clean(o.condition) || null,
        flaws: clean(o.flaws) || null,
        measurements: Array.isArray(o.measurements) ? (o.measurements as Measurement[]).filter((m) => m && typeof m.key === "string" && typeof m.inches === "number") : [],
      };
    });
}

/**
 * "What's included" lines for the buyer: title, size, measurements, flaws.
 * Never the SKU (that's seller-only).
 */
export function lotIncludedLines(items: LotItem[]): string[] {
  return items.map((it) => {
    const meas = measurementLines(it.measurements).map((l) => l.replace(/ \(approx\.\)$/, "")).join(", ");
    const bits = [it.title, it.size ? `Size ${it.size}` : null, meas || null, it.flaws ? `Flaws: ${it.flaws}` : null].filter(Boolean);
    return bits.join(". ").replace(/\.\./g, ".");
  });
}

/** One short summary sentence for the lot's description field. */
export function lotSummary(pieces: LotPiece[], title: string): string {
  return `${title.replace(/^Lot of \d+ /, `${pieces.length} `)}, sold together as one lot. Every piece is shown in the photos and listed below.`;
}

export interface LotDraftFields {
  title: string;
  item_type: string | null;
  size: string | null;
  brand: string | null;
  color: string | null;
  condition: string | null;
  flaws: string | null;
  material: string | null;
  vintage: string | null;
  description: string;
  suggested_price: number | null;
  best_offer_floor: number | null;
  cost_basis: number | null;
  photo_urls: string[];
  thumbnail_url: string | null;
  custom_sku: string | null;
  item_specifics: ReturnType<typeof lotSpecifics>;
  store_category_id: string | null;
  store_category_name: string | null;
  lot_items: LotItem[];
  package_override: { weightOz: number } | null;
  quantity: number;
}

/**
 * Everything the new lot draft gets. `weightOzOf` gives each piece's
 * shipping weight (its own package or the usual estimate); the lot ships
 * as all of them plus 2 oz of packing.
 */
export function buildLotDraft(pieces: LotPiece[], weightOzOf?: (p: LotPiece) => number | null): LotDraftFields {
  const title = lotTitle(pieces);
  const { price, floor } = lotPrice(pieces);
  const costs = pieces.map((p) => num(p.cost_basis)).filter((n): n is number => n != null && n >= 0);
  const photos = lotPhotos(pieces);
  const weights = weightOzOf ? pieces.map(weightOzOf) : [];
  const weightOz = weights.length && weights.every((w): w is number => w != null && w > 0) ? Math.ceil(weights.reduce((a, b) => a + b, 0) + 2) : null;
  const storeId = common(pieces.map((p) => clean(p.store_category_id)));
  return {
    title,
    item_type: clean(pieces[0]?.item_type) || null,
    size: common(pieces.map((p) => clean(p.size))),
    brand: common(pieces.map((p) => clean(p.brand))) ?? "Assorted",
    color: common(pieces.map((p) => clean(p.color))) ?? "Multicolor",
    condition: worstCondition(pieces.map((p) => p.condition)),
    flaws: pieces.some((p) => clean(p.flaws)) ? "Each piece's flaws are listed in the description." : null,
    material: common(pieces.map((p) => clean(p.material))),
    vintage: pieces.every((p) => /^yes$/i.test(clean(p.vintage))) ? "Yes" : null,
    description: lotSummary(pieces, title),
    suggested_price: price,
    best_offer_floor: floor,
    cost_basis: costs.length ? money(costs.reduce((a, b) => a + b, 0)) : null,
    photo_urls: photos,
    thumbnail_url: photos[0] ?? null,
    custom_sku: lotSkuField(pieces.map((p) => p.custom_sku)),
    item_specifics: lotSpecifics(pieces),
    store_category_id: storeId,
    store_category_name: storeId ? clean(pieces[0]?.store_category_name) || null : null,
    lot_items: lotItemsSnapshot(pieces),
    package_override: weightOz ? { weightOz } : null,
    quantity: 1,
  };
}

/** Round 5 #9: live items this old with no sale are worth offering as a lot. */
export const LIVE_LOT_MIN_DAYS = 90;

/**
 * Lot ideas for items already on eBay: cheap (under the seller's lot price),
 * live LIVE_LOT_MIN_DAYS+ days, same kind + size. Ask-first: nothing ends
 * until the seller taps (each piece's listing is ended, then the lot draft
 * is made for them to review and list).
 */
export function liveLotIdeas<T extends { id: string; price: unknown; itemType?: string | null; size?: string | null; listedAt?: string | null }>(
  items: T[], under: number, now = Date.now(),
): T[][] {
  const old = items.filter((it) => {
    const t = it.listedAt ? Date.parse(it.listedAt) : NaN;
    return Number.isFinite(t) && now - t >= LIVE_LOT_MIN_DAYS * 86_400_000;
  });
  return suggestLots(old, under);
}
