// "Fits like" line (advisor idea #6, Sel Dec 11, 2026: "never guess, only
// when it's 100% certain"). Adds one careful sentence after the measurements
// when the tag size is missing or clearly far from today's sizing, e.g.
// "Measures closer to a modern men's S. Please check the measurements above."
//
// It stays silent unless EVERY check passes:
//   * men's department (said by the AI or the item specifics),
//   * a plain tee/shirt, sweatshirt/hoodie, or jeans/pants (no jackets,
//     jerseys, women's, kids', cropped/boxy/oversized/slim cuts),
//   * the key measurement was read off a tape with high confidence and
//     isn't marked approximate,
//   * the number sits squarely inside one modern size (not near an edge),
//   * and either no size was read from a tag, or the tag size is 2+ sizes
//     (jeans: 3+ inches) away from what it measures.
// The eBay Size field is never touched; the line is plain description text
// the seller can delete on the review card. Pure, tested.
import type { Measurement } from "@/lib/item-specifics";

export interface FitsLikeInput {
  itemType?: string | null;
  suggestedTitle?: string | null;
  size?: string | null;
  fit?: string | null;
  style?: string | null;
  department?: string | null;
  itemSpecifics?: Record<string, string[]>;
  evidence?: { sizeFromTag?: boolean } | null;
  measurementsList?: Measurement[];
  measurementConfidence?: Partial<Record<Measurement["key"], number>>;
}

/** Tape confidence needed (the normal fill bar is 0.6). */
export const FITS_LIKE_MIN_CONFIDENCE = 0.85;
/** How far from a size's middle (inches) still counts as clearly that size. */
const BAND = 0.5;

const LETTERS = ["XS", "S", "M", "L", "XL", "2XL", "3XL"] as const;
type Letter = (typeof LETTERS)[number];

/** Modern US men's chest laid flat (pit to pit), middle of each size. */
const TEE_MIDDLE: Partial<Record<Letter, number>> = { S: 19, M: 21, L: 23, XL: 25, "2XL": 27, "3XL": 29 };
/** Sweatshirts and hoodies are cut about an inch fuller. */
const FLEECE_MIDDLE: Partial<Record<Letter, number>> = { S: 20, M: 22, L: 24, XL: 26, "2XL": 28, "3XL": 30 };

const RISKY_CUT = /\b(crop(ped)?|boxy|oversized?|slim|skinny|athletic|muscle|baby ?tee|fitted|relaxed|baggy|wide|tapered|tall|petite|big ?& ?tall|youth|kids?|boys?|girls?|toddler|women'?s|ladies|womens)\b/i;
const NOT_PLAIN = /\b(jackets?|coats?|vests?|jerseys?|blazers?|parkas?|bombers?|windbreakers?|cardigans?|sweaters?|polos?|button|flannel|dress shirt|tank|shorts|skirts?|overalls|leggings|joggers|sweatpants|cargos?|chinos?)\b/i;
const TEE = /\b(t-?shirts?|tees?)\b/i;
const FLEECE = /\b(sweatshirts?|hoodies?|crew ?necks?|pullovers?)\b/i;
const JEANS = /\b(jeans|denim pants)\b/i;

function isMens(r: FitsLikeInput): boolean {
  const dept = [r.department, ...(r.itemSpecifics?.["Department"] ?? [])].filter(Boolean).map((s) => String(s).trim().toLowerCase());
  return dept.length > 0 && dept.every((d) => d === "men" || d === "mens" || d === "men's");
}

function trusted(r: FitsLikeInput, key: Measurement["key"]): number | null {
  const m = (r.measurementsList ?? []).find((x) => x.key === key);
  const c = r.measurementConfidence?.[key];
  if (!m || m.approx || !Number.isFinite(m.inches) || typeof c !== "number" || c < FITS_LIKE_MIN_CONFIDENCE) return null;
  return m.inches;
}

/** The one size a chest measurement clearly is, or null when it's between sizes / off the chart. */
export function sizeForChest(inches: number, chart: Partial<Record<Letter, number>>): Letter | null {
  for (const [size, mid] of Object.entries(chart) as [Letter, number][]) {
    if (Math.abs(inches - mid) <= BAND) return size;
  }
  return null;
}

/** Tag size as a modern letter, or null when it isn't a plain letter size. */
export function letterSize(size: string | null | undefined): Letter | null {
  const s = (size ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const map: Record<string, Letter> = {
    XS: "XS", XSMALL: "XS", EXTRASMALL: "XS",
    S: "S", SM: "S", SMALL: "S",
    M: "M", MD: "M", MED: "M", MEDIUM: "M",
    L: "L", LG: "L", LARGE: "L",
    XL: "XL", XLARGE: "XL", EXTRALARGE: "XL",
    XXL: "2XL", "2XL": "2XL", "2X": "2XL",
    XXXL: "3XL", "3XL": "3XL", "3X": "3XL",
  };
  return map[s] ?? null;
}

/** A plain jeans waist size from the tag ("32", "W32", "32x30"), else null. */
export function waistSize(size: string | null | undefined): number | null {
  const m = /^\s*w?\s*(\d{2})(\s*[x/]\s*l?\s*\d{2})?\s*$/i.exec(size ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 24 && n <= 48 ? n : null;
}

/** The careful sentence, or null when it isn't 100% clear. */
export function fitsLikeLine(r: FitsLikeInput): string | null {
  if (!isMens(r)) return null;
  const text = `${r.itemType ?? ""} ${r.suggestedTitle ?? ""}`;
  if (RISKY_CUT.test(`${text} ${r.fit ?? ""} ${r.style ?? ""}`)) return null;
  if (NOT_PLAIN.test(text)) return null;
  const tagRead = !!r.evidence?.sizeFromTag;

  if (JEANS.test(text) && !TEE.test(text) && !FLEECE.test(text)) {
    const waist = trusted(r, "waist");
    if (waist == null || Math.abs(waist - Math.round(waist)) > 0.25) return null;
    const measured = Math.round(waist);
    if (measured < 26 || measured > 46) return null;
    const tag = tagRead ? waistSize(r.size) : null;
    if (tagRead && tag == null) return null; // tag says something we can't read as a waist: stay quiet
    if (tag != null && Math.abs(tag - measured) < 3) return null;
    return `Measures closer to a modern ${measured}" waist. Please check the measurements above.`;
  }

  const tee = TEE.test(text);
  const fleece = FLEECE.test(text);
  if (tee === fleece) return null; // neither, or both (unclear)
  const chest = trusted(r, "pitToPit");
  if (chest == null) return null;
  const measured = sizeForChest(chest, fleece ? FLEECE_MIDDLE : TEE_MIDDLE);
  if (!measured) return null;
  if (tagRead) {
    const tag = letterSize(r.size);
    if (!tag) return null;
    if (Math.abs(LETTERS.indexOf(tag) - LETTERS.indexOf(measured)) < 2) return null;
  }
  return `Measures closer to a modern men's ${measured}. Please check the measurements above.`;
}
