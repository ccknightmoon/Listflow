// Brand, size and condition fixed right on the review card (Dec 23, 2026).
// Pure. One change moves everything that names it: the item's own field,
// eBay's specific, and the word in the title, so they can't disagree.
import { fixSizeTypeForSize, missingRequiredAspects, type AspectDef, type Aspects } from "@/lib/item-specifics";
import { aspectProblems } from "@/lib/listing-problems";
import { isEnforcedList, mapSizeForDef } from "@/lib/size-mapping";
import { syncSizeInText, TITLE_MAX } from "@/lib/listing-consistency";
import { eraFirst } from "@/lib/seo-title";
import { ERA_ASPECTS, eraAspects, isEra, titleWithEra } from "@/lib/era";

export interface QuickFacts {
  brand?: string;
  size?: string;
  condition?: string;
  /** "90s", "Vintage", "Y2K"... ("" = no era). The seller's word: goes in the title and eBay's fields. */
  era?: string;
}

export interface FactSource {
  brand?: string | null;
  size?: string | null;
  condition?: string | null;
  title: string;
  aspects: Aspects;
}

export interface FactResult {
  brand: string;
  size: string;
  condition: string;
  title: string;
  aspects: Aspects;
  missingRequired?: string[];
  /** Only after an era fix: the item's own Vintage / Year Manufactured fields. */
  vintage?: string;
  yearManufactured?: string;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const noBrand = (b: string) => !b || /^(unbranded|no brand|none|n\/a)$/i.test(b);

const wordRe = (w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(w)}(?![\\p{L}\\p{N}]|[-/&][\\p{L}\\p{N}])`, "iu");
const hasWord = (title: string, w: string) => wordRe(w).test(title);

/** Down to 80 characters: the word "Size" goes first ("Size 2XL" -> "2XL"), then words at the end. A title naming the wrong brand or size is worse. */
function fit(title: string): string {
  let t = title;
  if (t.length > TITLE_MAX) t = tidy(t.replace(/\bSize (?=\S)/i, ""));
  while (t.length > TITLE_MAX && t.includes(" ")) t = t.slice(0, t.lastIndexOf(" "));
  return t.slice(0, TITLE_MAX);
}

/** Swap a whole word/phrase in a title; the old title when it isn't there. */
function swapInTitle(title: string, from: string, to: string): string {
  if (!from) return title;
  const re = wordRe(from);
  // "Nike" -> "Nike ACG" when the title already says "Nike ACG": leave it.
  if (!re.test(title) || (to && hasWord(title, to))) return title;
  const next = tidy(title.replace(re, (_m, before: string) => `${before}${to}`));
  return next ? fit(next) : title;
}

/** eBay's own size list for this category, or null when any size may be typed. */
export function sizeChoices(defs: AspectDef[] | null | undefined): string[] | null {
  const d = (defs ?? []).find((x) => x.name === "Size");
  return d && isEnforcedList(d) && d.values.length ? d.values : null;
}

/** Applies the seller's fix. `error` = plain words, nothing changed. */
export function applyQuickFacts(src: FactSource, patch: QuickFacts, defs?: AspectDef[] | null): FactResult | { error: string } {
  const out: FactResult = {
    brand: src.brand ?? "", size: src.size ?? "", condition: src.condition ?? "", title: src.title, aspects: { ...src.aspects },
  };
  if (patch.condition !== undefined) out.condition = patch.condition;
  if (patch.brand !== undefined) {
    const next = tidy(patch.brand).slice(0, 65);
    const brand = noBrand(next) ? "Unbranded" : next;
    if (!noBrand(out.brand)) out.title = swapInTitle(out.title, out.brand, noBrand(next) ? "" : brand);
    else if (!noBrand(next) && !hasWord(out.title, brand)) {
      // No brand before: it goes up front (the era stays first).
      const withBrand = eraFirst(`${brand} ${out.title}`, brand);
      if (withBrand.length <= TITLE_MAX) out.title = withBrand;
    }
    out.brand = brand;
    out.aspects["Brand"] = [brand];
  }
  if (patch.size !== undefined) {
    const typed = tidy(patch.size).slice(0, 50);
    if (!typed) return { error: "Type a size." };
    const def = (defs ?? []).find((d) => d.name === "Size");
    let size = typed;
    if (def && isEnforcedList(def)) {
      const hit = mapSizeForDef(typed, def, { brand: out.brand });
      if (!hit) return { error: `eBay doesn't have "${typed}" for this kind of item. Pick one from its list.` };
      size = hit.value;
    }
    // "Size L" -> "Size XL" first; else the letter size the title already names.
    const was = out.size.trim();
    const spelled = was ? swapInTitle(out.title, `Size ${was}`, `Size ${size}`) : out.title;
    if (spelled !== out.title) out.title = spelled;
    else {
      const synced = syncSizeInText(out.title, size);
      if (synced) out.title = fit(synced);
    }
    out.size = size;
    out.aspects["Size"] = [size];
    fixSizeTypeForSize(out.aspects, (defs ?? []).find((d) => d.name === "Size Type"));
  }
  if (patch.era !== undefined) {
    const era = patch.era;
    if (era && !isEra(era)) return { error: "Pick an era from the list." };
    out.title = titleWithEra(out.title, isEra(era) ? era : "", { brand: out.brand, size: out.size });
    for (const k of ERA_ASPECTS) delete out.aspects[k];
    const all = eraAspects(isEra(era) ? era : "");
    Object.assign(out.aspects, eraAspects(isEra(era) ? era : "", defs));
    out.vintage = all["Vintage"]?.[0] ?? "";
    out.yearManufactured = all["Year Manufactured"]?.[0] ?? "";
  }
  if (defs?.length) out.missingRequired = missingRequiredAspects(out.aspects, defs);
  return out;
}

/** Values eBay would refuse after the fix (same shape the batch card keeps). */
export function invalidAfter(aspects: Aspects, defs: AspectDef[]): Array<{ name: string; value: string }> {
  return aspectProblems(aspects, defs).filter((p) => p.kind === "invalid").map((p) => ({ name: p.aspect, value: p.value ?? "" }));
}

/** -$5 / +$5 on the card, never under eBay's $0.99. "" when there's no price yet. */
export function bumpPrice(price: number | null, by: number): string {
  if (price === null || !Number.isFinite(price)) return "";
  const cents = Math.max(99, Math.round(price * 100) + Math.round(by * 100));
  return String(cents / 100);
}

/** The AI's tag photo numbers, cleaned (the brand/size tag first). */
export function tagPhotoNumbers(raw: unknown, photoCount: number): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < photoCount))].slice(0, 4);
}
