import { syncSizeInText } from "@/lib/listing-consistency";
import { coveredTopics, dropRepeats, tightenSummary } from "@/lib/description-tighten";
import { lotIncludedLines, parseLotItems } from "@/lib/lots";
// Listing quality (Nov 2026): eBay item specifics, measurements, condition,
// title and description, built like a pro reseller's listing.
//
// Everything here is pure (no network) so it is unit-tested and shared by
// the analyze routes, the review screens and publishing.
import { mapSizeForDef, strictDefs, effectiveMode } from "@/lib/size-mapping";
import { isSizeLikeBrand } from "@/lib/title-subject";

// ------------------------------------------------------------- aspects --

export interface AspectDef {
  name: string; // eBay's localizedAspectName, original casing
  required: boolean;
  /** eBay's "RECOMMENDED" usage (shown in Seller Hub as recommended). */
  recommended: boolean;
  mode: "FREE_TEXT" | "SELECTION_ONLY";
  multi: boolean;
  values: string[]; // allowed / suggested values
  /** The browser copy only has part of eBay's list (long free-text lists like Brand). */
  valuesTruncated?: boolean;
  /** Values are Listflow's curated suggestions (eBay lists none; free text only). */
  curated?: boolean;
  /** eBay's aspectDataType when it isn't plain text ("NUMBER", "DATE"). */
  dataType?: string;
  /** eBay's aspectFormat for NUMBER/DATE aspects ("int32", "double", "YYYY"…). */
  format?: string;
}

/** eBay Taxonomy getItemAspectsForCategory → AspectDef[] (required first, then recommended, then the rest, eBay order kept). */
export function parseAspectDefs(raw: unknown): AspectDef[] {
  const list = (raw as { aspects?: unknown[] })?.aspects;
  if (!Array.isArray(list)) return [];
  const defs: AspectDef[] = [];
  for (const a of list as Array<Record<string, unknown>>) {
    const name = typeof a.localizedAspectName === "string" ? a.localizedAspectName : "";
    if (!name) continue;
    const c = (a.aspectConstraint ?? {}) as Record<string, unknown>;
    const usage = String(c.aspectUsage ?? "").toUpperCase();
    const dataType = String(c.aspectDataType ?? "").toUpperCase();
    const format = typeof c.aspectFormat === "string" ? c.aspectFormat : "";
    defs.push({
      ...(dataType && dataType !== "STRING" && dataType !== "STRING_ARRAY" ? { dataType } : {}),
      ...(format ? { format } : {}),
      name,
      required: c.aspectRequired === true || usage === "REQUIRED",
      recommended: usage === "RECOMMENDED",
      mode: c.aspectMode === "SELECTION_ONLY" ? "SELECTION_ONLY" : "FREE_TEXT",
      multi: c.itemToAspectCardinality === "MULTI",
      values: Array.isArray(a.aspectValues)
        ? (a.aspectValues as Array<{ localizedValue?: unknown }>).map((v) => String(v.localizedValue ?? "")).filter(Boolean)
        : [],
    });
  }
  const rank = (d: AspectDef) => (d.required ? 0 : d.recommended ? 1 : 2);
  return defs.map((d, i) => ({ d, i })).sort((x, y) => rank(x.d) - rank(y.d) || x.i - y.i).map((x) => x.d);
}

const norm = (s: string) =>
  s.toLowerCase().replace(/&/g, " and ").replace(/['’`.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// A few words sellers/AI use that eBay spells differently.
const SYNONYMS: Record<string, string[]> = {
  grey: ["gray"], gray: ["grey"],
  tshirt: ["t shirt", "tee"], tee: ["t shirt"],
  "crew neck": ["crewneck"], crewneck: ["crew neck"],
  "short sleeve": ["short sleeves"], "long sleeve": ["long sleeves"],
  "full zip": ["zip"], "zip up": ["zip"],
  mens: ["men"], womens: ["women"], "men s": ["men"], "women s": ["women"],
};

// Values that mean the same thing (any member → whichever spelling eBay's
// list uses). Countries are the common one: tags say "Made in USA".
const EQUIVALENT_GROUPS: string[][] = [
  ["united states", "united states of america", "usa", "us", "america", "the united states", "u s", "u s a"],
  ["united kingdom", "uk", "great britain", "britain", "england", "gb"],
  ["china", "prc", "peoples republic of china", "mainland china"],
  ["hong kong", "hong kong sar", "hong kong china"],
  ["taiwan", "republic of china"],
  ["south korea", "korea", "republic of korea", "korea republic of", "korea south"],
  ["vietnam", "viet nam"],
  ["turkey", "turkiye"],
  ["czech republic", "czechia"],
  ["macau", "macao"],
  ["dominican republic", "dominican rep"],
  ["el salvador", "salvador"],
  ["fall", "autumn"],
];
const EQUIV = new Map<string, string[]>();
for (const g of EQUIVALENT_GROUPS) for (const m of g) EQUIV.set(m, g);

/** Strip label noise the AI or a tag adds: "Made in USA", "Country of origin: China", trailing dots. */
export function cleanAspectInput(value: string): string {
  return value
    .trim()
    .replace(/^(made|manufactured|assembled|printed)\s+in\s+(the\s+)?/i, "")
    .replace(/^(country( of origin)?|country\/region of manufacture|origin)\s*[:\-]\s*/i, "")
    .replace(/[.;,\s]+$/, "")
    .trim();
}

/**
 * Best eBay value for `value`. SELECTION_ONLY aspects only accept a listed
 * value (null if none fits — never a guess); FREE_TEXT keeps the seller's
 * text but snaps to a listed value when it's the same thing.
 */
export function matchAllowedValue(value: string, def: Pick<AspectDef, "mode" | "values">): string | null {
  const v = cleanAspectInput(value);
  if (!v) return null;
  const n = norm(v);
  const group = EQUIV.get(n);
  if (!def.values.length) {
    if (def.mode === "SELECTION_ONLY") return null;
    // Free text: canonical spelling for known equivalents ("USA" → "United States").
    return group ? group[0].replace(/\b\w/g, (c) => c.toUpperCase()) : capLength(v);
  }
  const byNorm = new Map(def.values.map((a) => [norm(a), a]));
  if (byNorm.has(n)) return byNorm.get(n)!;
  for (const alt of group ?? []) if (byNorm.has(alt)) return byNorm.get(alt)!;
  for (const alt of SYNONYMS[n] ?? []) if (byNorm.has(alt)) return byNorm.get(alt)!;
  const compact = n.replace(/ /g, "");
  for (const [k, a] of byNorm) if (k.replace(/ /g, "") === compact) return a;
  // Singular/plural ("Pittsburgh Steeler" → "Pittsburgh Steelers").
  const sing = singularize(n);
  for (const [k, a] of byNorm) if (singularize(k) === sing) return a;
  const selection = def.mode === "SELECTION_ONLY";
  // Typos: the single closest value within a small edit distance (a tie
  // means "not sure" → no match). Free text only snaps when it's 1 edit away.
  const fuzzy = closestByEdits(n, [...byNorm.keys()], selection ? maxEditsFor(n) : Math.min(1, maxEditsFor(n)));
  if (fuzzy) return byNorm.get(fuzzy)!;
  if (selection) {
    // Whole-word containment of an allowed value INSIDE the seller's value
    // ("Heavyweight Cotton" → "Cotton"), longest first ("Light Blue" beats
    // "Blue"). Never the other way round, and never for free text (the
    // seller's own wording is kept there).
    const words = ` ${n} `;
    const hits = [...byNorm.entries()].filter(([k]) => k.length >= 3 && words.includes(` ${k} `));
    if (hits.length) return hits.sort((a, b) => b[0].length - a[0].length)[0][1];
    return null;
  }
  return capLength(v);
}

/** eBay's max length for an aspect value; cut at a word boundary. */
export const ASPECT_VALUE_MAX = 65;
export function capLength(v: string, max = ASPECT_VALUE_MAX): string {
  if (v.length <= max) return v;
  const cut = v.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return (at > max * 0.6 ? cut.slice(0, at) : v.slice(0, max)).trim();
}

function singularize(n: string): string {
  return n.split(" ").map((w) => (w.length > 3 && /ies$/.test(w) ? w.slice(0, -3) + "y" : w.length > 3 && /(ses|xes|ches|shes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w)).join(" ");
}

function maxEditsFor(n: string): number {
  return n.length <= 4 ? 0 : n.length <= 8 ? 1 : n.length <= 16 ? 2 : 3;
}

/** Levenshtein distance, bailing out early once over `limit`. */
export function editDistance(a: string, b: string, limit = Infinity): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** The unique key within `limit` edits of `n` (null if none, or a tie). */
function closestByEdits(n: string, keys: string[], limit: number): string | null {
  if (limit <= 0) return null;
  let best: string | null = null;
  let bestD = limit + 1;
  let tie = false;
  for (const k of keys) {
    const d = editDistance(n, k, limit);
    if (d < bestD) { best = k; bestD = d; tie = false; }
    else if (d === bestD && d <= limit) tie = true;
  }
  return best && bestD <= limit && !tie ? best : null;
}

export type Aspects = Record<string, string[]>;

function cleanValues(values: unknown): string[] {
  const arr = Array.isArray(values) ? values : typeof values === "string" ? values.split(/\s*[,;]\s*/) : [];
  const out: string[] = [];
  for (const x of arr) {
    const s = typeof x === "string" ? x.trim() : "";
    if (!s || /^(null|none|n\/?a|unknown|not visible|unbranded\?)$/i.test(s)) continue;
    if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

/**
 * Combine several aspect sources (later sources win per aspect: e.g. the
 * fixed draft fields, then the AI's category fill, then the seller's edits),
 * snap every value to eBay's allowed values for the category, and report
 * required aspects that are still empty.
 */
/**
 * "Fall/Winter", "Spring & Summer", "Cotton + Polyester" → parts. Only used
 * when the whole value isn't itself an allowed value (so real values with
 * "&" like "Big & Tall" or "Hook & Loop" stay whole).
 */
export function splitCombined(v: string): string[] {
  const parts = v.split(/\s*(?:\/|&|\+|,|\band\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 ? parts : [v];
}

const ALL_SEASONS = /^(all[- ]?seasons?|year[- ]?round|all[- ]?year|four seasons|4 seasons)$/i;
const FOUR_SEASONS = ["Spring", "Summer", "Fall", "Winter"];

/**
 * Values for one aspect: the whole value if eBay knows it, else its valid
 * parts ("Fall/Winter" → Fall, Winter). "All Seasons" → eBay's own
 * all-season value if listed, else the four seasons (multi-value only).
 * Single-value aspects always end up with ONE value.
 */
function matchWithSplit(v: string, def: AspectDef): string[] {
  const listed = (x: string | null) => !!x && def.values.some((a) => a === x);
  const cleaned = cleanAspectInput(v);
  if (ALL_SEASONS.test(cleaned)) {
    const own = def.values.find((a) => ALL_SEASONS.test(a));
    if (own) return [own];
    if (def.multi) {
      const four = FOUR_SEASONS.map((sn) => def.values.find((a) => a.toLowerCase() === sn.toLowerCase()) ?? (def.values.length === 0 ? sn : null)).filter((x): x is string => !!x);
      if (four.length) return four;
    }
    return def.mode === "SELECTION_ONLY" ? [] : [capLength(cleaned)];
  }
  // An exact eBay value wins outright ("Big & Tall", "Hook & Loop").
  if (def.values.some((a) => a.toLowerCase() === cleaned.toLowerCase())) return [def.values.find((a) => a.toLowerCase() === cleaned.toLowerCase())!];
  // Multi-value: a combined value whose parts are ALL eBay values is split
  // before any fuzzy/containment match could grab just one part.
  if (def.multi) {
    const parts = splitCombined(v);
    if (parts.length > 1) {
      const m = parts.map((p) => matchAllowedValue(p, def));
      if (m.every((x) => !!x && (listed(x) || def.values.length === 0))) return [...new Set(m as string[])];
    }
  }
  // Single-value with a list: "Fall/Winter" → its FIRST valid part (not
  // whichever part a containment match happens to find).
  if (!def.multi && def.values.length > 0 && (def.mode === "SELECTION_ONLY" || /,/.test(v))) {
    const parts = splitCombined(v);
    if (parts.length > 1) {
      const first = parts.map((p) => matchAllowedValue(p, def)).find((x) => listed(x));
      if (first) return [first];
    }
  }
  const whole = matchAllowedValue(v, def);
  if (whole && (listed(whole) || def.values.length === 0) && !(!def.multi && /,/.test(whole))) return [whole];
  const parts = def.multi || def.mode === "SELECTION_ONLY" || def.values.length > 0 ? splitCombined(v) : v.split(/\s*,\s*/).filter(Boolean);
  if (parts.length > 1) {
    const matched = parts.map((p) => matchAllowedValue(p, def)).filter((x): x is string => !!x);
    const valid = matched.filter((x) => listed(x) || (def.mode !== "SELECTION_ONLY" && def.values.length === 0));
    if (def.multi) {
      // Use the split only if every part is a real eBay value.
      if (valid.length === parts.length) return [...new Set(valid)];
    } else if (valid.length && (def.mode === "SELECTION_ONLY" || /,/.test(v))) {
      return [valid[0]]; // "V-Neck, Round" → "V-Neck"
    } else if (def.mode !== "SELECTION_ONLY" && /,/.test(v)) {
      return [capLength(parts[0])];
    }
  }
  // Single-value free text keeps combined wording like "Cotton/Polyester".
  return whole ? [whole] : [];
}

// Aspects eBay only takes as a number, even when its metadata says plain
// free text (Dec 20, 2026: "Fabric Weight" in T-Shirts came back FREE_TEXT,
// the AI wrote "Heavy", and eBay refused the listing with error 21919323
// "Fabric weight must be greater than 0. Enter up to 1 number after the
// decimal"). Older cached metadata has no dataType, so these go by name too.
const NUMBER_ONLY_ASPECTS = new Set(["fabric weight"]);
const NUMBER_UNITS = /^(oz|ozs|ounces?|gsm|g\/m2|g\/m²|grams?|g|lbs?|pounds?|in|inch(es)?|"|cm|mm)\.?$/i;

/** True when eBay only accepts a number for this aspect. */
export function isNumberAspect(def: Pick<AspectDef, "name" | "dataType"> | undefined, name?: string): boolean {
  if (def?.dataType === "NUMBER") return true;
  return NUMBER_ONLY_ASPECTS.has((def?.name ?? name ?? "").trim().toLowerCase());
}

/**
 * A value eBay will take for a number-only aspect: "5.3 oz" → "5.3",
 * "180 gsm" → "180", "6" → "6". Words ("Heavy", "Midweight"), zero and
 * anything else that isn't a plain number (with an optional unit) → null,
 * so the aspect is left blank instead of blocking the listing.
 */
export function numberAspectValue(value: string, def?: Pick<AspectDef, "format">): string | null {
  const m = String(value ?? "").trim().replace(/,/g, ".").match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (!m) return null;
  if (m[2] && !NUMBER_UNITS.test(m[2].trim())) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const whole = /^int/i.test(def?.format ?? "");
  const r = whole ? Math.round(n) : Math.round(n * 10) / 10;
  return r > 0 ? String(r) : null;
}

export function mergeAspects(sources: Aspects[], defsIn: AspectDef[], opts: { onlyKnown?: boolean } = {}): { aspects: Aspects; missingRequired: string[]; dropped: Array<{ name: string; value: string }>; sizeNote?: string } {
  // eBay enforces some "FREE_TEXT" lists (clothing Size) — treat them as
  // selection-only so a raw tag value ("9") is mapped or left blank, never
  // sent (src/lib/size-mapping.ts).
  const defs = strictDefs(defsIn);
  const byLower = new Map(defs.map((d) => [d.name.toLowerCase(), d]));
  const merged = new Map<string, { name: string; values: string[] }>();
  for (const src of sources) {
    for (const [rawName, rawValues] of Object.entries(src ?? {})) {
      const values = cleanValues(rawValues);
      const key = rawName.trim().toLowerCase();
      if (!key) continue;
      if (values.length === 0) { if (merged.has(key) && Array.isArray(rawValues) && rawValues.length === 0) merged.delete(key); continue; }
      const def = byLower.get(key);
      merged.set(key, { name: def?.name ?? rawName.trim(), values });
    }
  }
  const aspects: Aspects = {};
  const dropped: Array<{ name: string; value: string }> = [];
  const brand = merged.get("brand")?.values[0] ?? null;
  let sizeNote: string | undefined;
  for (const [key, { name, values }] of merged) {
    const def = byLower.get(key);
    if (!def) {
      // Not one of this category's aspects: when we have the category's
      // list, it isn't offered in any dropdown and isn't sent to eBay.
      if (opts.onlyKnown && defs.length > 0) { values.forEach((v) => dropped.push({ name, value: v })); continue; }
      if (isNumberAspect(undefined, name)) {
        const nums = values.map((v) => numberAspectValue(v)).filter((x): x is string => !!x);
        values.filter((v) => !numberAspectValue(v)).forEach((v) => dropped.push({ name, value: v }));
        if (nums.length) aspects[name] = nums.slice(0, 1);
        continue;
      }
      aspects[name] = values.map((v) => capLength(v));
      continue;
    }
    if (isNumberAspect(def)) {
      const nums = [...new Set(values.map((v) => numberAspectValue(v, def)).filter((x): x is string => !!x))];
      values.filter((v) => !numberAspectValue(v, def)).forEach((v) => dropped.push({ name, value: v }));
      const keep = def.multi ? nums.slice(0, 30) : nums.slice(0, 1);
      if (keep.length) aspects[def.name] = keep;
      continue;
    }
    const out: string[] = [];
    for (const v of values) {
      // Tag sizes in brand/international notation (Lacoste "9" = 4XL).
      const sized = mapSizeForDef(v, def, { brand });
      if (sized) { if (!out.includes(sized.value)) out.push(sized.value); if (sized.note) sizeNote = sized.note; continue; }
      const m = matchWithSplit(v, def);
      if (m.length) { for (const x of m) if (!out.includes(x)) out.push(x); } else dropped.push({ name, value: v });
    }
    const final = def.multi ? out.slice(0, 30) : out.slice(0, 1);
    if (final.length) aspects[def.name] = final;
  }
  fixSizeTypeForSize(aspects, byLower.get("size type"));
  // A size label read as the brand ("XXX", Dec 12) is never sent as the brand.
  const brandKey = byLower.get("brand")?.name ?? "Brand";
  if (isSizeLikeBrand(aspects[brandKey]?.[0])) aspects[brandKey] = ["Unbranded"];
  return { aspects, missingRequired: missingRequiredAspects(aspects, defs), dropped, ...(sizeNote ? { sizeNote } : {}) };
}

export function missingRequiredAspects(aspects: Aspects, defs: AspectDef[]): string[] {
  const have = new Set(Object.entries(aspects).filter(([, v]) => v?.length).map(([k]) => k.toLowerCase()));
  return defs.filter((d) => d.required && !have.has(d.name.toLowerCase())).map((d) => d.name);
}

// ------------------------------------------------- draft fields → aspects --

export interface DraftFacts {
  title?: string | null;
  brand?: string | null;
  color?: string | null;
  size?: string | null;
  department?: string | null;
  item_type?: string | null;
  style?: string | null;
  material?: string | null;
  theme?: string | null;
  sleeve_length?: string | null;
  neckline?: string | null;
  fit?: string | null;
  pattern?: string | null;
  vintage?: string | null;
  character?: string | null;
  character_family?: string | null;
  year_manufactured?: string | null;
  season?: string | null;
}

const ok = (v: string | null | undefined): v is string => typeof v === "string" && v.trim() !== "" && v.trim().toLowerCase() !== "null" && v.trim().toLowerCase() !== "unknown";

/** 3XL and up (XXXL, 4XL, 5XL…): eBay doesn't take these with Size Type "Regular" (error 21920468). */
export function isExtendedSize(size: string | null | undefined): boolean {
  const s = (size || "").trim().toUpperCase().replace(/\s+/g, "");
  return /^(X{3,6}L|[3-9]XL|[3-9]X)(T|B|BIG|TALL)?$/.test(s);
}

/**
 * Size Type that goes with an extended size (Dec 12: Sel's 3XL tee was
 * refused with "Regular"): women's = Plus, everything else = Big & Tall.
 * Changes only a "Regular" (or empty) Size Type, and only to a value the
 * category offers.
 */
export function fixSizeTypeForSize(aspects: Aspects, sizeTypeDef: AspectDef | undefined): void {
  const size = aspects["Size"]?.[0];
  if (!isExtendedSize(size)) return;
  const key = sizeTypeDef?.name ?? "Size Type";
  const cur = aspects[key]?.[0];
  if (cur && cur.toLowerCase() !== "regular") return;
  const women = /^wom[ae]n/i.test(aspects["Department"]?.[0] ?? "");
  const want = women ? ["Plus"] : ["Big & Tall", "Big and Tall", "Big"];
  const offered = sizeTypeDef?.values ?? [];
  const pick = offered.length ? want.map((w) => offered.find((v) => v.toLowerCase() === w.toLowerCase())).find(Boolean) : want[0];
  if (pick) aspects[key] = [pick];
}

/** eBay "Size Type" from the tag notation / title (Plus, Petite, Big & Tall…). */
export function detectSizeType(size: string | null | undefined, title: string | null | undefined): string {
  const s = (size || "").trim().toUpperCase();
  const t = (title || "").toLowerCase();
  if (/\bplus[\s-]?size\b/.test(t) || /^[1-5]X$/.test(s) || /\d+W$/.test(s)) return "Plus";
  if (/\bpetite\b/.test(t) || /\dP$/.test(s) || /^[SMLX]+P$/.test(s)) return "Petite";
  if (/\bbig\s*&?\s*tall\b/.test(t) || /^\d*XLT$/.test(s)) return "Big & Tall";
  if (/\bjuniors?\b/.test(t)) return "Juniors";
  if (/\btall\b/.test(t)) return "Tall";
  if (isExtendedSize(s)) return /\b(women'?s?|ladies)\b/.test(t) ? "Plus" : "Big & Tall";
  return "Regular";
}

/** The fixed draft columns as eBay aspect names (the base layer). */
export function aspectsFromDraft(d: DraftFacts): Aspects {
  const a: Aspects = {};
  const title = d.title ?? "";
  const lower = title.toLowerCase();
  const dept = ok(d.department) ? d.department : /\b(women'?s?|ladies)\b/.test(lower) ? "Women" : /\b(men'?s?)\b/.test(lower) ? "Men" : /\bunisex\b/.test(lower) ? "Unisex Adult" : null;
  if (dept) a["Department"] = [dept];
  if (ok(d.brand)) a["Brand"] = [d.brand];
  if (ok(d.color)) a["Color"] = d.color.split(/\s*[,/]\s*/).filter(Boolean);
  if (ok(d.size)) {
    a["Size"] = [d.size];
    a["Size Type"] = [detectSizeType(d.size, title)];
    const pants = d.size.match(/^(\d{2})\s*[xX]\s*(\d{2})$/);
    if (pants) { a["Waist Size"] = [`${pants[1]} in`]; a["Inseam"] = [`${pants[2]} in`]; }
    if (/\b(shoes?|boots?|sneakers?|sandals?|loafers?|heels?)\b/.test(lower)) a["US Shoe Size"] = [d.size];
  }
  if (ok(d.item_type)) a["Type"] = [d.item_type];
  if (ok(d.style)) a["Style"] = [d.style];
  if (ok(d.material)) a["Material"] = d.material.split(/\s*[,/]\s*/).filter(Boolean);
  if (ok(d.theme)) a["Theme"] = d.theme.split(",").map((t) => t.trim()).filter(Boolean);
  if (ok(d.sleeve_length)) a["Sleeve Length"] = [d.sleeve_length];
  if (ok(d.neckline)) a["Neckline"] = [d.neckline];
  if (ok(d.fit)) a["Fit"] = [d.fit];
  if (ok(d.pattern)) a["Pattern"] = [d.pattern];
  if (ok(d.vintage)) a["Vintage"] = [/^y/i.test(d.vintage) ? "Yes" : "No"];
  if (ok(d.character)) a["Character"] = [d.character];
  if (ok(d.character_family)) a["Character Family"] = [d.character_family];
  if (ok(d.year_manufactured)) { a["Year Manufactured"] = [d.year_manufactured]; a["Decade"] = [decadeFromRange(d.year_manufactured)].filter(Boolean) as string[]; }
  if (ok(d.season)) a["Season"] = [d.season];
  for (const k of Object.keys(a)) if (!a[k].length) delete a[k];
  return a;
}

function decadeFromRange(r: string): string | null {
  const m = r.match(/(19|20)(\d)\d/);
  return m ? `${m[1]}${m[2]}0s` : /pre-?1960/i.test(r) ? null : null;
}

// --------------------------------------------------------- measurements --

export interface Measurement {
  key: "pitToPit" | "length" | "sleeve" | "shoulder" | "waist" | "inseam" | "rise" | "legOpening" | "hip";
  inches: number;
  approx: boolean;
}

const MEASUREMENT_LABELS: Record<Measurement["key"], string> = {
  pitToPit: "Pit to pit",
  length: "Length",
  sleeve: "Sleeve",
  shoulder: "Shoulder to shoulder",
  waist: "Waist",
  inseam: "Inseam",
  rise: "Rise",
  legOpening: "Leg opening",
  hip: "Hip",
};
export const MEASUREMENT_ORDER = Object.keys(MEASUREMENT_LABELS) as Measurement["key"][];

/** "22 inches", "~22.5\"", "approx 22 1/2 in" → { inches, approx }. Null if no plausible number. */
export function parseMeasurement(raw: unknown): { inches: number; approx: boolean } | null {
  if (typeof raw === "number") return raw > 0 && raw < 100 ? { inches: raw, approx: false } : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const approx = /approx|about|around|~|\?|unclear|est/.test(s);
  const cm = /\bcm\b/.test(s);
  const m = s.match(/(\d+(?:\.\d+)?)(?:\s+(\d)\/(\d))?/);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (m[2] && m[3] && Number(m[3]) > 0) n += Number(m[2]) / Number(m[3]);
  if (cm) n = n / 2.54;
  n = Math.round(n * 4) / 4; // nearest quarter inch
  if (!(n > 0 && n < 100)) return null;
  return { inches: n, approx };
}

export function measurementsFrom(raw: Partial<Record<Measurement["key"], unknown>> | null | undefined): Measurement[] {
  if (!raw) return [];
  const out: Measurement[] = [];
  for (const key of MEASUREMENT_ORDER) {
    const p = parseMeasurement(raw[key]);
    if (p) out.push({ key, ...p });
  }
  return out;
}

const fmtIn = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}"`;

/** "Pit to pit: 22" (approx.)" lines, in a fixed order. */
export function measurementLines(ms: Measurement[]): string[] {
  return MEASUREMENT_ORDER.flatMap((k) => ms.filter((m) => m.key === k)).map((m) => `${MEASUREMENT_LABELS[m.key]}: ${fmtIn(m.inches)}${m.approx ? " (approx.)" : ""}`);
}

/** Measured waist/inseam/rise as aspects, only when the category has them and nothing better is set. */
export function measurementAspects(ms: Measurement[], defs: AspectDef[]): Aspects {
  const names = new Set(defs.map((d) => d.name.toLowerCase()));
  const a: Aspects = {};
  const get = (k: Measurement["key"]) => ms.find((m) => m.key === k);
  const w = get("waist"), i = get("inseam"), r = get("rise");
  if (w && names.has("waist size")) a["Waist Size"] = [`${Math.round(w.inches)} in`];
  if (i && names.has("inseam")) a["Inseam"] = [`${Math.round(i.inches)} in`];
  if (r && names.has("rise")) a["Rise"] = [`${Math.round(r.inches * 2) / 2} in`];
  return a;
}

// ------------------------------------------------------------ condition --

export type ConditionLabel = "New with tags" | "New without tags" | "Excellent used" | "Good - minor flaws" | "Fair - notable flaws";

// Preferred eBay condition enums per Listflow label, best first. Apparel
// categories use the 2025 pre-owned values; others the classic USED_*.
const CONDITION_PREFS: Record<ConditionLabel, string[]> = {
  "New with tags": ["NEW"],
  "New without tags": ["NEW_OTHER", "NEW_WITH_DEFECTS"],
  "Excellent used": ["PRE_OWNED_EXCELLENT", "USED_EXCELLENT", "USED_VERY_GOOD", "USED_GOOD"],
  "Good - minor flaws": ["USED_EXCELLENT", "USED_GOOD", "USED_VERY_GOOD"],
  "Fair - notable flaws": ["PRE_OWNED_FAIR", "USED_ACCEPTABLE", "USED_GOOD"],
};

/**
 * eBay condition enum for this label, chosen from what the CATEGORY accepts
 * (eBay Metadata condition policy). Never upgrades a condition: if nothing
 * matching is allowed, returns null so the caller falls back.
 */
export function pickCondition(label: string | null | undefined, allowed: string[] | null): string | null {
  const prefs = CONDITION_PREFS[(label ?? "") as ConditionLabel];
  if (!prefs) return null;
  if (!allowed || allowed.length === 0) return null;
  const set = new Set(allowed.map((a) => a.toUpperCase()));
  return prefs.find((p) => set.has(p)) ?? null;
}

/** eBay condition-policy IDs → Inventory API enums (Metadata API returns numeric IDs). */
export const CONDITION_ID_TO_ENUM: Record<string, string> = {
  "1000": "NEW", "1500": "NEW_OTHER", "1750": "NEW_WITH_DEFECTS",
  "2750": "LIKE_NEW", "2990": "PRE_OWNED_EXCELLENT", "3000": "USED_EXCELLENT", "3010": "PRE_OWNED_FAIR",
  "4000": "USED_VERY_GOOD", "5000": "USED_GOOD", "6000": "USED_ACCEPTABLE", "7000": "FOR_PARTS_OR_NOT_WORKING",
};

/**
 * Honest buyer-facing condition note: tier + every visible flaw, no fluff.
 * `photosMentioned`: the Store intro / notes already tell buyers to check
 * the photos, so it isn't said again here.
 */
export function conditionNote(label: string | null | undefined, flaws: string | null | undefined, opts: { photosMentioned?: boolean } = {}): string {
  const f = (flaws ?? "").trim().replace(/\s+/g, " ");
  const base: Record<string, string> = {
    "New with tags": "New with tags.",
    "New without tags": "New without tags, unworn.",
    "Excellent used": "Excellent pre-owned condition.",
    "Good - minor flaws": "Good pre-owned condition.",
    "Fair - notable flaws": "Fair pre-owned condition with noticeable wear.",
  };
  const head = base[label ?? ""] ?? "Pre-owned.";
  const photos = opts.photosMentioned ? "" : " Please see all photos.";
  if (!f) return /^New/.test(label ?? "") ? head : `${head} No major flaws.${photos}`;
  return `${head} Flaws: ${f.replace(/\.?$/, ".")}${photos}`;
}

// ---------------------------------------------------------------- title --

export const TITLE_MAX = 80;
// Spammy / against eBay policy or misleading without proof.
const BANNED = /\b(l@@k|look!+|wow!*|must see|rare!*|htf|nwot\?|authentic\??|100% authentic|not fake|free shipping|fast ship(ping)?)\b/gi;

/** Clean a title: no spam words, single spaces, no duplicate words, ≤ 80 chars cut at a word boundary. */
export function fitTitle(raw: string | null | undefined): string {
  let t = (raw ?? "").replace(BANNED, " ").replace(/[|*~^]+/g, " ").replace(/\s+/g, " ").trim();
  const seen = new Set<string>();
  t = t.split(" ").filter((w) => {
    const k = w.toLowerCase().replace(/[^a-z0-9#&/'-]/g, "");
    if (!k) return false;
    if (k.length > 2 && seen.has(k)) return false;
    seen.add(k);
    return true;
  }).join(" ");
  if (t.length <= TITLE_MAX) return t;
  const cut = t.slice(0, TITLE_MAX + 1);
  const at = cut.lastIndexOf(" ");
  return (at > 40 ? cut.slice(0, at) : t.slice(0, TITLE_MAX)).replace(/[\s,\-/&]+$/, "");
}

export interface TitleParts {
  brand?: string | null;
  vintage?: boolean;
  era?: string | null; // "90s", "Y2K"
  department?: string | null; // Men's / Women's
  itemType?: string | null;
  details?: string[]; // team, player, character, style, material, features
  size?: string | null;
  color?: string | null;
}

/**
 * Title in eBay search order: Vintage/Era + Brand + Item type + key details
 * + Size + Color, filled up to 80 chars; lowest-priority details drop first.
 */
export function composeTitle(p: TitleParts): string {
  // Era first (Dec 15, 2026, Sel), brand right after it.
  const head = [
    p.vintage ? "Vintage" : null,
    ok(p.era) ? p.era : null,
    ok(p.brand) && !/^unbranded$/i.test(p.brand!) ? p.brand : null,
  ].filter(Boolean) as string[];
  const dept = ok(p.department) ? (/^wom/i.test(p.department!) ? "Women's" : /^men/i.test(p.department!) ? "Men's" : /unisex/i.test(p.department!) ? "Unisex" : null) : null;
  const type = ok(p.itemType) ? p.itemType! : "";
  const tail = [ok(p.size) ? `Size ${p.size!.replace(/^size\s*/i, "")}` : null, ok(p.color) ? p.color : null].filter(Boolean) as string[];
  const details = (p.details ?? []).filter(ok);
  // Add details while they fit (head + type + details + tail ≤ 80).
  const pick: string[] = [];
  for (const d of details) {
    if ([...head, dept, type, ...pick, d, ...tail].filter(Boolean).join(" ").length <= TITLE_MAX) pick.push(d);
  }
  return fitTitle([...head, dept, type, ...pick, ...tail].filter(Boolean).join(" "));
}

// ---------------------------------------------------------- description --

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface DescriptionInput {
  title: string;
  summary?: string | null; // AI blurb; tightened to one factual sentence
  details: Array<[string, string | null | undefined]>; // e.g. ["Brand","Carhartt"]
  measurements: Measurement[];
  conditionLabel?: string | null;
  flaws?: string | null;
  notes?: string | null; // seller's shipping/returns notes (Settings)
  /** Not shown to buyers (Sel, Dec 2026): the SKU goes only in eBay's seller-only Custom label/SKU field. */
  sku?: string | null;
  /** Settings → Store intro text (added on top later): used only to avoid repeating it. */
  intro?: string | null;
  /** Vintage backed by a tag/date/era; otherwise the word is dropped from the summary. */
  vintageEvidence?: boolean;
  /** A lot: one line per piece ("What's included"). Never carries SKUs. */
  included?: string[];
}

/**
 * Clean, mobile-friendly HTML (eBay strips scripts/CSS files; inline styles
 * and simple tags are fine). Short and non-repeating (Dec 2026): no heading
 * repeating the title (eBay shows it right above), one factual summary
 * sentence, only useful details, and nothing the Store intro or the
 * Shipping & returns notes already say (description-tighten.ts).
 */
export function buildDescriptionHtml(d: DescriptionInput): string {
  const p = (s: string) => `<p style="margin:0 0 10px">${s}</p>`;
  const h = (s: string) => `<h3 style="font-size:16px;margin:16px 0 6px">${esc(s)}</h3>`;
  const ul = (items: string[]) => (items.length ? `<ul style="margin:0 0 10px;padding-left:18px">${items.map((i) => `<li>${i}</li>`).join("")}</ul>` : "");
  const shown = d.details.filter(([k, v]) => ok(v ?? null) && !(k === "Color" && /^multi/i.test(String(v))));
  const details = shown.map(([k, v]) => `<b>${esc(k)}:</b> ${esc(String(v))}`);
  const covered = coveredTopics(d.intro, d.notes);
  const summary = tightenSummary(d.summary, { reference: [d.title, ...d.details.map(([, v]) => v ?? "")].join(" "), vintageEvidence: !!d.vintageEvidence });
  // The header says it once; no "(approx.)" on every line.
  const meas = measurementLines(d.measurements).map((l) => esc(l.replace(/ \(approx\.\)$/, "")));
  const measHeader = covered.has("measure-flat") ? "Measurements" : "Measurements (taken flat, approximate)";
  const condition = conditionNote(d.conditionLabel, d.flaws, { photosMentioned: covered.has("photos") });
  const notes = ok(d.notes ?? null) ? dropRepeats(d.notes!.trim(), [d.intro ?? "", summary, condition]) : "";
  const parts = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;max-width:700px">`,
    summary ? p(esc(summary)) : "",
    d.included?.length ? h(`What's included (${d.included.length} items)`) + `<ol style="margin:0 0 10px;padding-left:22px">${d.included.map((i) => `<li>${esc(i)}</li>`).join("")}</ol>` : "",
    details.length ? h("Details") + ul(details) : "",
    meas.length ? h(measHeader) + ul(meas) : "",
    h("Condition") + p(esc(condition)),
    notes ? h("Shipping & returns") + p(esc(notes).replace(/\n+/g, "<br>")) : "",
    `</div>`,
  ];
  return parts.filter(Boolean).join("");
}

/** Removes the "SKU 1750" line and the heading that repeated the title from our older layout. */
export function stripBuyerHiddenParts(html: string): string {
  return html
    .replace(/<p style="margin:12px 0 0;color:#888;font-size:12px">SKU [^<]*<\/p>/g, "")
    .replace(/(<div style="font-family:Arial[^>]*>)<h2 style="font-size:18px;margin:0 0 10px">[^<]*<\/h2>/, "$1");
}

/** True if a saved description is already our HTML template (don't wrap it twice). */
export function isTemplateHtml(s: string | null | undefined): boolean {
  return !!s && /^<div style="font-family:Arial/.test(s.trim());
}

/** The seller-facing summary text out of an older plain description (drops our old "Measurements: …" line). */
export function plainSummary(desc: string | null | undefined): string {
  if (!desc || isTemplateHtml(desc)) return "";
  return desc.split(/\n+/).filter((l) => !/^Measurements:/i.test(l.trim())).join(" ").trim();
}

// ------------------------------------------------------ AI fill prompt --

/** Aspects worth asking the AI about (skip ones already filled), with allowed values when the list is short. */
export function aspectsToAsk(defs: AspectDef[], already: Aspects, maxAspects = 45): Array<{ name: string; required: boolean; multi: boolean; allowed?: string[] }> {
  const have = new Set(Object.keys(already).map((k) => k.toLowerCase()));
  return defs
    .filter((d) => (d.required || d.recommended) && !have.has(d.name.toLowerCase()))
    .slice(0, maxAspects)
    .map((d) => ({
      name: d.name,
      required: d.required,
      multi: d.multi,
      ...(d.values.length > 0 && d.values.length <= 60 ? { allowed: d.values } : {}),
    }));
}

/** Parse the AI's {"aspects":[{"name","values"}]} answer into Aspects (unknown/blank dropped). */
export function parseAiAspects(raw: unknown): Aspects {
  const list = (raw as { aspects?: unknown })?.aspects;
  const out: Aspects = {};
  if (!Array.isArray(list)) return out;
  for (const item of list as Array<{ name?: unknown; values?: unknown }>) {
    if (typeof item?.name !== "string") continue;
    const vals = cleanValues(item.values);
    if (vals.length) out[item.name] = vals;
  }
  return out;
}

// ------------------------------------------------------------- storage --

export interface StoredSpecificsShape {
  categoryId: string | null;
  /** eBay category path shown on the review screen. */
  categoryPath?: string | null;
  /** Nothing eBay suggested fit the item — the seller should confirm the category. */
  categoryNeedsReview?: boolean;
  aspects: Aspects;
  measurements: Measurement[];
  /** The seller said the item has no tag (round 5): kept so the brand & size list stops asking. */
  noTag?: boolean;
  /** The AI saw more than one item in the photos (Dec 12): listing waits for the seller. */
  mixedPhotos?: boolean;
  /** Photos where a split by look wasn't sure an item starts (Dec 15): ringed on Check photos. */
  unsurePhotos?: string[];
  /** Photos moved on Check photos; the AI is reading the item again (Dec 15). Holds listing. */
  rereading?: boolean;
}

/** The draft's photos looked like more than one item and the seller hasn't cleared it. */
export function draftPhotosMixed(itemSpecifics: unknown): boolean {
  if (!itemSpecifics || typeof itemSpecifics !== "object") return false;
  const s = itemSpecifics as { mixedPhotos?: unknown; rereading?: unknown };
  // A re-read after Check photos holds the item too: its text may not match its photos yet.
  return s.mixedPhotos === true || s.rereading === true;
}

/** Validate drafts.item_specifics input from the browser (bounded, typed). Null if unusable. */
export function sanitizeStoredSpecifics(raw: unknown): StoredSpecificsShape | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const categoryId = typeof r.categoryId === "string" && /^\d{1,12}$/.test(r.categoryId) ? r.categoryId : null;
  const aspects: Aspects = {};
  const src = r.aspects && typeof r.aspects === "object" ? (r.aspects as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(src).slice(0, 80)) {
    const name = k.trim().slice(0, 65);
    if (!name || !Array.isArray(v)) continue;
    aspects[name] = v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 65)).filter(Boolean).slice(0, 30);
  }
  const measurements: Measurement[] = Array.isArray(r.measurements)
    ? (r.measurements as Array<Record<string, unknown>>)
        .filter((m) => MEASUREMENT_ORDER.includes(m?.key as Measurement["key"]) && typeof m.inches === "number" && m.inches > 0 && m.inches < 100)
        .map((m) => ({ key: m.key as Measurement["key"], inches: Math.round((m.inches as number) * 4) / 4, approx: m.approx === true }))
        .slice(0, 12)
    : [];
  const categoryPath = typeof r.categoryPath === "string" ? r.categoryPath.slice(0, 300) : null;
  return { categoryId, categoryPath, categoryNeedsReview: r.categoryNeedsReview === true, aspects, measurements, ...(r.noTag === true ? { noTag: true } : {}), ...(r.mixedPhotos === true ? { mixedPhotos: true } : {}), ...unsureOf(r.unsurePhotos), ...(r.rereading === true ? { rereading: true } : {}) };
}

function unsureOf(raw: unknown): { unsurePhotos?: string[] } {
  if (!Array.isArray(raw)) return {};
  const list = raw.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 1000).slice(0, 40);
  return list.length ? { unsurePhotos: list } : {};
}

/** Supabase/PostgREST error for a column that doesn't exist yet (migration not applied). */
export function isMissingColumnError(err: { code?: string; message?: string } | null | undefined, column: string): boolean {
  if (!err) return false;
  const m = (err.message ?? "").toLowerCase();
  return (err.code === "42703" || err.code === "PGRST204" || m.includes("could not find")) && m.includes(column.toLowerCase());
}

// ------------------------------------------------- listing description --

const LEGACY_LABELS: Array<[RegExp, Measurement["key"]]> = [
  [/pit\s*to\s*pit|p2p|chest/i, "pitToPit"],
  [/^length|body length/i, "length"],
  [/sleeve/i, "sleeve"],
  [/shoulder/i, "shoulder"],
  [/waist/i, "waist"],
  [/inseam/i, "inseam"],
  [/rise/i, "rise"],
  [/leg opening/i, "legOpening"],
];

/** Measurements from an older plain description ("Measurements: Pit to pit: 22 inches, Length: 28 inches."). */
export function measurementsFromDescription(desc: string | null | undefined): Measurement[] {
  if (!desc || isTemplateHtml(desc)) return [];
  const line = desc.split(/\n+/).find((l) => /^\s*Measurements:/i.test(l));
  if (!line) return [];
  const raw: Partial<Record<Measurement["key"], string>> = {};
  for (const part of line.replace(/^\s*Measurements:\s*/i, "").replace(/\.$/, "").split(/\s*,\s*/)) {
    const [label, value] = part.split(/\s*:\s*/);
    const hit = LEGACY_LABELS.find(([re]) => re.test((label ?? "").trim()));
    if (hit && value && !raw[hit[1]]) raw[hit[1]] = value;
  }
  return measurementsFrom(raw);
}

/** The listing's HTML description from the draft + its final aspects. */
export function listingDescriptionHtml(
  draft: { title?: string | null; description?: string | null; condition?: string | null; flaws?: string | null; custom_sku?: string | null; lot_items?: unknown },
  aspects: Aspects,
  measurements: Measurement[],
  notes: string | null | undefined,
  /** "Lacoste size 9 = 4XL": keeps the tag's own size next to eBay's. */
  sizeNote?: string | null,
  /** Settings → Store intro text, so the body doesn't repeat it. */
  intro?: string | null,
): string {
  // A saved copy of our older layout: same body, minus the SKU line and the title heading.
  if (isTemplateHtml(draft.description)) return stripBuyerHiddenParts(draft.description!.trim());
  const first = (...names: string[]) => names.map((n) => aspects[n]?.join(", ")).find(Boolean) ?? null;
  const sizeText = [first("Size"), first("Size Type") && first("Size Type") !== "Regular" ? first("Size Type") : null].filter(Boolean).join(" ") || null;
  // Only facts a buyer uses (the type is in the title; "Multicolor" says nothing).
  const details: Array<[string, string | null]> = [
    ["Brand", first("Brand")],
    ["Size", sizeText && sizeNote ? `${sizeText} (tag: ${sizeNote})` : sizeText],
    ["Department", first("Department")],
    ["Model / line", [first("Product Line"), first("Model")].filter(Boolean).join(" ") || null],
    ["Team / player", [first("Team"), first("Player"), first("Jersey Number") ? `#${first("Jersey Number")}` : null].filter(Boolean).join(" ") || null],
    ["Era", first("Decade") ?? (first("Vintage") === "Yes" ? "Vintage" : null)],
    ["Material", first("Outer Shell Material", "Material", "Fabric Type")],
    ["Color", first("Color")],
    ["Made in", first("Country/Region of Manufacture")],
  ];
  return buildDescriptionHtml({
    title: draft.title ?? "",
    // The summary may still name the AI's first size after the size was changed (Dec 13, 2026).
    summary: (() => { const sm = plainSummary(draft.description); return syncSizeInText(sm, first("Size")) ?? sm; })(),
    details,
    measurements,
    conditionLabel: draft.condition,
    flaws: draft.flaws,
    notes,
    sku: draft.custom_sku ?? null,
    intro: intro ?? null,
    vintageEvidence: first("Vintage") === "Yes" || !!first("Decade"),
    included: lotIncludedLines(parseLotItems(draft.lot_items)),
  });
}


/** Closest allowed values for a value eBay won't accept (for one-tap fixes). */
export function suggestAllowedValues(value: string, def: Pick<AspectDef, "values">, max = 3): string[] {
  const n = norm(cleanAspectInput(value));
  if (!n || !def.values.length) return [];
  const words = new Set(n.split(" "));
  const scored = def.values.map((a) => {
    const an = norm(a);
    const aw = an.split(" ");
    let score = aw.filter((w) => words.has(w)).length * 3;
    if (an.startsWith(n) || n.startsWith(an)) score += 4;
    if (an[0] === n[0]) score += 1;
    score += Math.max(0, 6 - editDistance(n, an, 6)); // close spellings rank high
    score -= Math.abs(an.length - n.length) / 10;
    return { a, score };
  });
  return scored.filter((x) => x.score > 1).sort((x, y) => y.score - x.score).slice(0, max).map((x) => x.a);
}

/**
 * Is this value a real problem for eBay? Only for selection-only aspects
 * whose FULL allowed list we have, and only if no allowed value matches.
 * Free-text aspects accept any value, so they're never flagged.
 */
export function isRejectedValue(value: string, def: Pick<AspectDef, "mode" | "values" | "valuesTruncated"> & { name?: string }): boolean {
  const mode = effectiveMode({ name: "", ...def });
  if (mode !== "SELECTION_ONLY" || def.valuesTruncated || def.values.length === 0) return false;
  return matchAllowedValue(value, { ...def, mode }) === null;
}
