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
import { mapSizeForDef } from "@/lib/size-mapping";

export interface NoTagCtx {
  brandFromTag: boolean;
  sizeFromTag: boolean;
  /** Garment kind from classifyGarment ("top", "bottom", ...). */
  kind: string;
  title?: string | null;
  itemType?: string | null;
  measurements: Measurement[];
}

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
    if (mensOk && TOPS.has(ctx.kind) && m("pitToPit") != null) {
      raw = letterFromChest(m("pitToPit")!, FULL_CUT.test(text), womens) ?? nearestLetter(m("pitToPit")!, FULL_CUT.test(text), womens);
      from = `${m("pitToPit")}" pit to pit`;
    } else if (mensOk && !womens && ctx.kind === "bottom" && m("waist") != null) {
      raw = waistFromMeasure(m("waist")!);
      from = `${m("waist")}" waist`;
    }
    const value = raw ? (mapSizeForDef(raw, sizeDef)?.value ?? acceptsValue(sizeDef, raw)) : null;
    if (value) {
      out[sizeDef.name] = [value];
      notes.push(`No size tag seen, so Size ${value} was picked from the measurements (${from}). Check it.`);
    } else {
      notes.push("No size tag seen: pick the size on the card (from the measurements or how it fits).");
    }
  }
  // Size Type: almost every adult clothing item is "Regular".
  const sizeTypeDef = findDef(defs, "Size Type");
  if (sizeTypeDef?.required && !first(out, sizeTypeDef.name)) {
    const v = acceptsValue(sizeTypeDef, "Regular");
    if (v) out[sizeTypeDef.name] = [v];
  }

  // Any other required pick-list field still empty (Style, Type, ...): use an
  // eBay value that the item's own title or type already says.
  const words = ` ${[ctx.title, ctx.itemType, ...Object.values(out).flat()].filter(Boolean).join(" ").toLowerCase()} `;
  for (const def of defs) {
    if (!def.required || first(out, def.name) || !def.values.length) continue;
    const v = valueFromWords(def.values, words) ?? styleDefault(def, words);
    if (v) {
      out[def.name] = [v];
      notes.push(`${def.name} set to ${v} from the item's title. Change it if it's wrong.`);
    }
  }
  return { aspects: out, notes };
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
