// Per-photo fingerprint for grouping (Sel, Dec 12: "no group ever gets
// mixed ... from the material to the colors to everything").
//
// Read in the same AI call that finds the SKU cards (256 px thumbnails), so
// it costs only a few extra output words per photo. Deliberately coarse:
// kind of shot, kind of item, 1-2 main colours of the item itself, print or
// not, and how the fabric LOOKS (real fibre content only comes from tags).
// Matching is tolerant on purpose (navy ~ black, sweatshirt ~ jacket): a
// conflict must be obvious before anything is flagged, and moving a photo
// always needs a second, independent clue (group-consistency.ts).
// Pure functions only -- tested in photo-fingerprint.test.ts.

export const SHOTS = ["front", "back", "detail", "tag", "tape", "flaw", "card", "other"] as const;
export type Shot = (typeof SHOTS)[number];

export const ITEM_TYPES = [
  "tee", "polo", "shirt", "sweatshirt", "sweater", "jacket", "vest",
  "jeans", "pants", "shorts", "dress", "skirt", "hat", "shoes", "bag", "accessory", "other",
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const COLORS = [
  "black", "white", "gray", "navy", "blue", "red", "maroon", "pink", "purple",
  "green", "olive", "yellow", "orange", "brown", "tan", "cream", "multi",
] as const;
export type Color = (typeof COLORS)[number];

export const FABRICS = ["denim", "leather", "fleece", "nylon", "knit", "woven", "unknown"] as const;
export type Fabric = (typeof FABRICS)[number];

export interface Fingerprint {
  shot: Shot;
  type: ItemType;
  /** Main colours of the item itself ([] when no item is visible, e.g. a tag close-up). */
  colors: Color[];
  print: boolean;
  fabric: Fabric;
}

/** JSON schema (strict) for one photo's fingerprint, used inside the card-finding call. */
export const FINGERPRINT_ITEM_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["index", "shot", "type", "colors", "print", "fabric"],
  properties: {
    index: { type: "integer" },
    shot: { type: "string", enum: [...SHOTS] },
    type: { type: "string", enum: [...ITEM_TYPES] },
    colors: { type: "array", items: { type: "string", enum: [...COLORS] } },
    print: { type: "boolean" },
    fabric: { type: "string", enum: [...FABRICS] },
  },
} as const;

export const FINGERPRINT_PROMPT = `ALSO describe EVERY photo (index 0 to N-1, none skipped) in "photos":
- shot: "front" / "back" = the whole item (front side / back side); "detail" = part of the item (collar, logo, pocket, print up close); "tag" = brand/size/care label close-up; "tape" = a measuring tape on the item; "flaw" = a stain/hole/wear close-up; "card" = a number-marker photo; "other" = anything else.
- type: the kind of item in the photo ("other" if you can't tell).
- colors: the 1-2 main colours of the ITEM ITSELF (not the background, hands, table, tag or tape). Use "multi" for many-coloured items. Empty list if the item isn't visible.
- print: true if the item has a graphic, logo print or pattern visible in this photo.
- fabric: how the material LOOKS ("unknown" if you can't tell).`;

const has = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/** Pure: the model's "photos" list -> one fingerprint (or null) per photo index of the chunk. */
export function parseFingerprints(raw: unknown, count: number): Array<Fingerprint | null> {
  const out: Array<Fingerprint | null> = new Array(Math.max(0, count)).fill(null);
  if (!Array.isArray(raw)) return out;
  for (const r of raw) {
    const o = (r ?? {}) as Record<string, unknown>;
    const i = o.index;
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= count || out[i]) continue;
    const colors = Array.isArray(o.colors) ? [...new Set(o.colors.filter((c): c is Color => has(COLORS, c)))].slice(0, 3) : [];
    out[i] = {
      shot: has(SHOTS, o.shot) ? o.shot : "other",
      type: has(ITEM_TYPES, o.type) ? o.type : "other",
      colors,
      print: o.print === true,
      fabric: has(FABRICS, o.fabric) ? o.fabric : "unknown",
    };
  }
  return out;
}

// Kinds that can be told apart reliably. Overlapping sets = tolerant:
// a zip hoodie read as "jacket" one time and "sweatshirt" the next is fine.
const TYPE_SETS: ReadonlyArray<ReadonlyArray<ItemType>> = [
  ["tee", "polo", "shirt", "sweatshirt", "sweater"],
  ["sweatshirt", "sweater", "jacket", "vest", "shirt"],
  ["jeans", "pants", "shorts"],
  ["dress", "skirt"],
  ["hat"],
  ["shoes"],
  ["bag", "accessory"],
];

export function typesConflict(a: ItemType, b: ItemType): boolean {
  if (a === b || a === "other" || b === "other") return false;
  return !TYPE_SETS.some((s) => s.includes(a) && s.includes(b));
}

// Colours that photos (lighting, phone white balance) mix up.
const NEAR: Record<Color, Color[]> = {
  black: ["navy", "gray", "brown"],
  white: ["cream", "gray"],
  gray: ["black", "white", "navy", "cream"],
  navy: ["black", "blue", "gray", "purple"],
  blue: ["navy", "purple"],
  red: ["maroon", "pink", "orange"],
  maroon: ["red", "brown", "purple"],
  pink: ["red", "purple"],
  purple: ["navy", "blue", "maroon", "pink"],
  green: ["olive"],
  olive: ["green", "brown", "tan"],
  yellow: ["orange", "tan", "cream"],
  orange: ["red", "yellow", "brown"],
  brown: ["tan", "maroon", "olive", "black", "orange"],
  tan: ["brown", "cream", "olive", "yellow"],
  cream: ["white", "tan", "yellow", "gray"],
  multi: [],
};

function colorClose(a: Color, b: Color): boolean {
  return a === b || a === "multi" || b === "multi" || NEAR[a].includes(b);
}

/** Both have colours and none of them is close to any of the other's. */
export function colorsConflict(a: Color[], b: Color[]): boolean {
  if (!a.length || !b.length) return false;
  return !a.some((x) => b.some((y) => colorClose(x, y)));
}

const HARD_FABRICS: Fabric[] = ["denim", "leather", "fleece", "nylon"];
export function fabricsConflict(a: Fabric, b: Fabric): boolean {
  return a !== b && HARD_FABRICS.includes(a) && HARD_FABRICS.includes(b);
}

/** Whole-item shots: the ones that say what the item is. */
export const isBody = (f: Fingerprint | null | undefined): f is Fingerprint => !!f && (f.shot === "front" || f.shot === "back");

/** Close-ups that show the item's colour (tag close-ups don't count: the label's colour isn't the item's). */
export const isColorCloseup = (f: Fingerprint | null | undefined): boolean =>
  !!f && (f.shot === "tape" || f.shot === "flaw" || (f.shot === "detail" && !f.print)) && f.colors.length > 0;

/** Two whole-item shots that can't be the same item. */
export function bodiesConflict(a: Fingerprint, b: Fingerprint): boolean {
  return typesConflict(a.type, b.type) || colorsConflict(a.colors, b.colors) || fabricsConflict(a.fabric, b.fabric);
}

/**
 * A clash strong enough to act on by itself: a different KIND of item or a
 * clearly different fabric. Colour alone never moves anything (teal reads
 * blue one time and green the next; heather, ecru, big back prints).
 */
export function bodiesClashStrongly(a: Fingerprint, b: Fingerprint): boolean {
  return typesConflict(a.type, b.type) || fabricsConflict(a.fabric, b.fabric);
}

/** Two whole-item shots that agree on everything that can be read (kind, colour, fabric). */
export function bodiesAgree(a: Fingerprint, b: Fingerprint): boolean {
  return !bodiesConflict(a, b);
}

/**
 * How a photo fits a set of whole-item shots (an item's "identity"):
 * "conflict" = clearly another item, "fits" = clearly this one,
 * "unknown" = can't tell (tag close-up, nothing to compare).
 */
export function photoFit(f: Fingerprint | null | undefined, bodies: Fingerprint[]): "fits" | "conflict" | "unknown" {
  if (!f || !bodies.length) return "unknown";
  if (f.shot === "front" || f.shot === "back") {
    const bad = bodies.filter((b) => bodiesConflict(f, b)).length;
    if (bad === 0) return "fits";
    return bad * 2 > bodies.length ? "conflict" : "unknown";
  }
  if (isColorCloseup(f)) {
    const withColor = bodies.filter((b) => b.colors.length);
    if (!withColor.length) return "unknown";
    const bad = withColor.filter((b) => colorsConflict(f.colors, b.colors)).length;
    if (bad === 0) return "fits";
    return bad * 2 > withColor.length ? "conflict" : "unknown";
  }
  return "unknown";
}

/**
 * Pure: the item's identity = the biggest set of whole-item shots that all
 * agree with one anchor shot, if it's a clear majority (2+ shots and more
 * than half). null when there aren't enough shots or they don't agree.
 */
export function identityOf(fps: Array<Fingerprint | null | undefined>): Fingerprint[] | null {
  const bodies = fps.filter(isBody);
  if (bodies.length < 2) return null;
  let best: Fingerprint[] = [];
  for (const anchor of bodies) {
    const set = bodies.filter((b) => b === anchor || bodiesAgree(anchor, b));
    if (set.length > best.length) best = set;
  }
  return best.length >= 2 && best.length * 2 > bodies.length ? best : null;
}

/** Pure: every whole-item shot agrees with every other (3+ shots): clearly one item. */
export function clearlyOneItem(fps: Array<Fingerprint | null | undefined>): boolean {
  const bodies = fps.filter(isBody);
  if (bodies.length < 3) return false;
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) if (bodiesConflict(bodies[i], bodies[j])) return false;
  return true;
}
