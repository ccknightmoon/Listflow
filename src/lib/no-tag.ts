// Items with no tag (Sel, Dec 11, 2026: "a bunch of used clothing items
// don't have any tags"). eBay requires Brand and Size in most clothing
// categories, so an untagged item used to stop at "Fill eBay's required
// specifics". This fills the two only when nothing was read and the
// category requires them, and always says so on the card so the seller can
// change it:
//   * Brand -> "Unbranded" (eBay's own value for items with no brand).
//   * Size  -> from the tape measurements: men's/unisex/women's tops (pit
//              to pit) and men's pants (waist), only when the number sits
//              close to one size (not kids'). Otherwise Size stays empty and the seller
//              picks it (one tap on the size chip).
// Nothing here ever blocks a photo, an item or a listing. Pure, tested.
import type { AspectDef, Aspects, Measurement } from "@/lib/item-specifics";
import { fixSizeTypeForSize } from "@/lib/item-specifics";
import { mapSizeForDef } from "@/lib/size-mapping";
import { pickFromChart, type TeeChart } from "@/lib/size-chart";

export interface NoTagCtx {
  brandFromTag: boolean;
  sizeFromTag: boolean;
  /** A tag was in the photos (its size line just couldn't be read). */
  tagSeen?: boolean;
  /** Garment kind from classifyGarment ("top", "bottom", ...). */
  kind: string;
  title?: string | null;
  itemType?: string | null;
  measurements: Measurement[];
  /** What the AI read for the fabric (care tag), if anything. */
  material?: string | null;
  /** The seller's own tee chart (learned from their listed tees), when there's enough data. */
  teeChart?: TeeChart | null;
}

/** Start of the card note when a tag was there but its size couldn't be read. */
export const UNREADABLE = "Couldn't read the size on the tag,";

const TOPS = new Set(["top", "sports-jersey", "outerwear"]);
/** Middle of each modern US men's size, chest laid flat (pit to pit). */
const TEE: Array<[string, number]> = [["XS", 17], ["S", 19], ["M", 21], ["L", 23], ["XL", 25], ["2XL", 27], ["3XL", 29], ["4XL", 31]];
/** Sweatshirts, hoodies and jackets run about an inch fuller. */
const FULL: Array<[string, number]> = TEE.map(([s, n]) => [s, n + 1]);
/** Women's tops, chest laid flat, middle of each size. */
const WOMENS: Array<[string, number]> = [["XS", 16.5], ["S", 17.5], ["M", 18.5], ["L", 20], ["XL", 21.5], ["2XL", 23], ["3XL", 24.5]];
const FULL_CUT = /\b(sweatshirts?|hoodies?|crew ?necks?|pullovers?|jackets?|coats?|parkas?|windbreakers?|bombers?|fleece)\b/i;
const WOMENS_WORDS = /\b(women'?s|womens|ladies|juniors?)\b/i;
const KIDS = /\b(girls?|boys?|kids?|youth|toddler|baby|infant|maternity)\b/i;

const first = (a: Aspects, k: string) => a[k]?.[0]?.trim() ?? "";

function findDef(defs: AspectDef[], name: string): AspectDef | undefined {
  return defs.find((d) => d.name.toLowerCase() === name.toLowerCase());
}

function acceptsValue(def: AspectDef, value: string): string | null {
  if (def.mode === "FREE_TEXT" || def.valuesTruncated || !def.values.length) return value;
  return def.values.find((v) => v.toLowerCase() === value.toLowerCase()) ?? null;
}

/** Letter size from the chest, only when it's within an inch of one size's middle. */
export function letterFromChest(inches: number, full: boolean, womens = false): string | null {
  if (!Number.isFinite(inches) || inches < 14 || inches > 34) return null;
  const chart = womens ? WOMENS : full ? FULL : TEE;
  const band = womens ? 0.75 : 1;
  let best: [string, number] | null = null;
  for (const row of chart) if (!best || Math.abs(row[1] - inches) < Math.abs(best[1] - inches)) best = row;
  return best && Math.abs(best[1] - inches) <= band ? best[0] : null;
}

/** Waist size in whole inches from a pants waist laid flat or around (26-48). */
export function waistFromMeasure(inches: number): string | null {
  if (!Number.isFinite(inches)) return null;
  // Laid flat (13-24) -> double it; around (26-48) -> as is.
  const around = inches >= 13 && inches <= 24 ? inches * 2 : inches;
  if (around < 26 || around > 48) return null;
  return String(Math.round(around));
}

export function noTagFill(aspects: Aspects, defs: AspectDef[], ctx: NoTagCtx): { aspects: Aspects; notes: string[] } {
  const out: Aspects = { ...aspects };
  const notes: string[] = [];

  const brandDef = findDef(defs, "Brand");
  if (brandDef?.required && !first(out, "Brand") && !ctx.brandFromTag) {
    const v = acceptsValue(brandDef, "Unbranded");
    if (v) {
      out[brandDef.name] = [v];
      notes.push("No brand tag seen, so Brand is set to Unbranded. Change it if you know the brand.");
    }
  }

  const sizeDef = findDef(defs, "Size");
  if (sizeDef?.required && !first(out, sizeDef.name) && !ctx.sizeFromTag) {
    const dept = first(out, "Department").toLowerCase();
    const text = `${ctx.title ?? ""} ${ctx.itemType ?? ""} ${dept}`;
    const womens = dept === "women" || WOMENS_WORDS.test(text);
    // eBay says "Unisex Adults" in some categories, "Unisex Adult" in others.
    const mensOk = !KIDS.test(text) && (womens || !dept || dept === "men" || dept.startsWith("unisex"));
    const m = (k: Measurement["key"]) => ctx.measurements.find((x) => x.key === k)?.inches;
    let raw: string | null = null;
    let from = "";
    let between = "";
    if (mensOk && TOPS.has(ctx.kind) && m("pitToPit") != null) {
      const pit = m("pitToPit")!;
      const full = FULL_CUT.test(text);
      // The seller's own sizes first (vintage tees run a size smaller than modern charts).
      const own = !womens && ctx.teeChart ? pickFromChart(pit, ctx.teeChart, full ? 1 : 0) : null;
      raw = own?.size ?? letterFromChest(pit, full, womens) ?? nearestLetter(pit, full, womens);
      from = `${pit}" pit to pit${own ? ", by your own sizes" : ""}`;
      if (own?.between) between = `Between ${own.size} and ${own.between} by the measurements (${pit}" pit to pit): check which fits.`;
    } else if (mensOk && !womens && ctx.kind === "bottom" && m("waist") != null) {
      raw = waistFromMeasure(m("waist")!);
      from = `${m("waist")}" waist`;
    }
    const value = raw ? (mapSizeForDef(raw, sizeDef)?.value ?? acceptsValue(sizeDef, raw)) : null;
    if (value) {
      out[sizeDef.name] = [value];
      notes.push(ctx.tagSeen
        ? `${UNREADABLE} so Size ${value} is a guess from the measurements (${from}). Check the tag photo.`
        : `No size tag seen, so Size ${value} was picked from the measurements (${from}). Check it.`);
      if (between) notes.push(between);
    } else {
      notes.push(ctx.tagSeen ? `${UNREADABLE} pick the size on the card (check the tag photo).` : "No size tag seen: pick the size on the card (from the measurements or how it fits).");
    }
  }
  // Size Type: almost every adult clothing item is "Regular".
  const sizeTypeDef = findDef(defs, "Size Type");
  if (sizeTypeDef?.required && !first(out, sizeTypeDef.name)) {
    const v = acceptsValue(sizeTypeDef, "Regular");
    if (v) out[sizeTypeDef.name] = [v];
    // 3XL and up need Big & Tall (men) / Plus (women), never Regular.
    fixSizeTypeForSize(out, sizeTypeDef);
  }

  // Any other required pick-list field still empty (Style, Type, ...): use an
  // eBay value that the item's own title or type already says.
  const words = ` ${[ctx.title, ctx.itemType, ctx.material, ...Object.values(out).flat()].filter(Boolean).join(" ").toLowerCase()} `;
  for (const def of defs) {
    if (!def.required || first(out, def.name) || !def.values.length) continue;
    const isMaterial = MATERIAL_FIELD.test(def.name);
    // A fabric field reads only the fabric/title words, never "Cotton" from an unrelated field.
    const from = isMaterial ? ` ${[ctx.material, ctx.title, ctx.itemType].filter(Boolean).join(" ").toLowerCase()} ` : words;
    const v = valueFromWords(def.values, from) ?? styleDefault(def, words);
    if (v) {
      out[def.name] = [v];
      notes.push(`${def.name} set to ${v} from the item's title. Change it if it's wrong.`);
      continue;
    }
    // Sel, Dec 12: required fields must complete on their own in every category.
    const guess = isMaterial ? materialGuess(def, from, ctx.kind) : null;
    if (guess) {
      out[def.name] = [guess];
      notes.push(`${def.name} set to ${guess}, the usual fabric for this kind of item. Check the care tag.`);
    }
  }
  return { aspects: out, notes };
}

const MATERIAL_FIELD = /\b(material|fabric)\b/i;

/** The usual fabric when nothing names one (only values eBay lists). */
export function materialGuess(def: AspectDef, words: string, kind: string): string | null {
  const pick = (...vs: string[]) => {
    for (const v of vs) { const hit = acceptsValue({ ...def, mode: "SELECTION_ONLY", valuesTruncated: false }, v); if (hit) return hit; }
    return null;
  };
  if (/\bfaux leather|vegan leather|pleather\b/.test(words)) return pick("Faux Leather", "Polyurethane");
  if (/\b(leather|suede)\b/.test(words)) return pick("Leather");
  if (/\b(denim|jeans?|canvas|duck|chambray|flannel|corduroy|t-?shirts?|tees?|oxford)\b/.test(words)) return pick("Cotton");
  if (/\b(wool|tweed|cardigan|sweaters?|knit)\b/.test(words)) return pick("Wool", "Acrylic");
  if (/\b(rain|shell|windbreaker|puffer|down (?:jacket|coat|vest)|nylon|track|parka|anorak|softshell)\b/.test(words)) return pick("Polyester", "Nylon");
  if (/\b(fleece|athletic|jersey|activewear|sweatshirts?|hoodies?)\b/.test(words)) return pick(/fleece|athletic|jersey|activewear/.test(words) ? "Polyester" : "Cotton Blend", "Cotton", "Polyester");
  if (kind === "outerwear") return pick("Polyester", "Nylon");
  return pick("Cotton", "Polyester");
}

/** Style eBay requires but nothing names: pullover/zip from the garment, else Casual. */
function styleDefault(def: AspectDef, words: string): string | null {
  if (def.name.toLowerCase() !== "style") return null;
  const pick = (v: string) => acceptsValue({ ...def, mode: "SELECTION_ONLY", valuesTruncated: false }, v);
  if (/\bzip/.test(words)) return pick("Full Zip") ?? pick("Casual");
  if (/\b(sweatshirts?|hoodies?|crew ?necks?|pullovers?|sweaters?)\b/.test(words)) return pick("Pullover") ?? pick("Casual");
  return pick("Casual");
}

/** Closest letter size when the chest isn't near one size's middle (still within 2"). */
export function nearestLetter(inches: number, full: boolean, womens = false): string | null {
  if (!Number.isFinite(inches)) return null;
  const chart = womens ? WOMENS : full ? FULL : TEE;
  let best: [string, number] | null = null;
  for (const row of chart) if (!best || Math.abs(row[1] - inches) < Math.abs(best[1] - inches)) best = row;
  return best && Math.abs(best[1] - inches) <= 2 ? best[0] : null;
}

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The longest eBay value whose words appear in the text (plural "s" allowed). */
export function valueFromWords(values: string[], text: string): string | null {
  let best: string | null = null;
  for (const v of values) {
    const t = v.trim().toLowerCase();
    if (t.length < 3 || /^(other|n\/a|none|unknown)$/.test(t)) continue;
    const re = new RegExp(`[^a-z0-9]${esc(t).replace(/[\s-]+/g, "[\\s-]?")}s?[^a-z0-9]`);
    if (re.test(text) && (!best || t.length > best.length)) best = v;
  }
  return best;
}
