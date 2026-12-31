// SEO title from VALIDATED specifics (so it never contradicts them), in
// eBay buyer-search order:
//   Vintage/era (only if evidenced) · Brand · key descriptors (team/player/#,
//   character, model/line, single stitch, graphic) · Men's/Women's · item
//   type (buyer term) · notable features · Size · Color
// ≤ 80 chars, no ALL CAPS, no filler/repeats, nothing unverified.
import { fitTitle, TITLE_MAX, type Aspects } from "@/lib/item-specifics";
import { isBlankBrand, isSizeLikeBrand, subjectKey, titleHasSubject } from "@/lib/title-subject";

// Buyer search terms for common types.
const BUYER_TERMS: Array<[RegExp, (graphic: boolean) => string]> = [
  [/^t-?shirts?$|^tees?$/i, (g) => (g ? "Graphic Tee" : "T-Shirt")],
  [/^hoodies?$|hooded sweatshirt/i, () => "Hoodie"],
  [/^sweatshirts?$|crewneck sweatshirt/i, () => "Sweatshirt"],
  [/^jerseys?$/i, () => "Jersey"],
  [/^jeans?$/i, () => "Jeans"],
  [/^button-?(up|down)( shirt)?$/i, () => "Button-Up Shirt"],
  [/^polos?( shirt)?$/i, () => "Polo Shirt"],
];

const KEEP_UPPER = new Set(["NFL", "NBA", "MLB", "NHL", "MLS", "NCAA", "WNBA", "USA", "UK", "XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL", "5XL", "XLT", "LT", "OG", "NWT", "NWOT", "Y2K", "MLB", "UFC", "WWE", "WWF", "NASA", "UCLA", "USC", "LSU", "TCU", "BYU", "DC", "RN", "II", "III", "IV"]);

/** "CARHARTT DETROIT JACKET" → "Carhartt Detroit Jacket", keeping acronyms/sizes. */
export function deCaps(s: string): string {
  return s.split(/(\s+)/).map((w) => {
    const core = w.replace(/[^A-Za-z0-9]/g, "");
    if (!core || KEEP_UPPER.has(core.toUpperCase()) && core === core.toUpperCase()) return w;
    // Model codes keep their caps: M-65, OG-107, MA-1, CWU-45P, 501XX.
    if (/\d/.test(core)) return w;
    if (core.length > 3 && core === core.toUpperCase() && /[A-Z]/.test(core)) return w.charAt(0) + w.slice(1).toLowerCase();
    return w;
  }).join("");
}

const first = (a: Aspects, ...names: string[]) => names.map((n) => a[n]?.[0]).find((v) => !!v && v.trim()) ?? null;

export interface TitleEvidence {
  vintage?: boolean; // vintage evidenced (date code/tag)
  era?: string | null; // "90s", "Y2K" — evidenced only
  singleStitch?: boolean;
  graphic?: boolean;
  /** What the print says (title-subject.ts): band/tour/year, movie, team, event... */
  subject?: string | null;
  /** Model/designation read from the labels (e.g. "M-65 Field Jacket", "501"). */
  model?: string | null;
  /** Whose size it is when the tag says so ("Youth"); wins over the Department. */
  deptWord?: string | null;
  /** Extra buyer search words the photos support (fill the space up to 80). */
  keywords?: string[] | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// An era word on its own: Vintage, Y2K, 80s, '90s, 1980s, 2000s. A plain year
// ("Mardi Gras '93", "Open 2003") is part of what's printed and stays put.
const ERA_TOKEN = /^(vintage|vtg|y2k|'?[2-9]0'?s|(19[2-9]0|20[01]0)'?s)$/i;
const VINTAGE_LOOK = /^(wash(ed)?|style|inspired|look|finish|clothing|havana|collection|series|reproduction|repro)$/i;

/**
 * Era first (Dec 15, 2026, Sel: "the era ... should be the first thing in
 * the listing title"). Moves the era words already in the title (they're
 * only there with evidence) to the front, "Vintage" first, the rest of the
 * title (brand next) in its own order. Never adds an era; same length.
 *   "Harley-Davidson Ft. Lauderdale Vintage 2000s T-Shirt"
 *   → "Vintage 2000s Harley-Davidson Ft. Lauderdale T-Shirt"
 */
export function eraFirst(title: string, brand?: string | null): string {
  const { era, rest } = splitEra(title, brand);
  return era.length ? [...era, ...rest].join(" ") : title;
}

/** A title's bare era words ("Vintage" first) and everything else, in order. */
export function splitEra(title: string, brand?: string | null): { era: string[]; rest: string[] } {
  const words = title.split(/\s+/).filter(Boolean);
  // Words of the brand stay where they are ("Levi's Vintage Clothing").
  const keep = new Set<number>();
  const bw = (brand ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (bw.length) {
    for (let i = 0; i + bw.length <= words.length; i++) {
      if (bw.every((b, j) => words[i + j].toLowerCase() === b)) for (let j = 0; j < bw.length; j++) keep.add(i + j);
    }
  }
  const era: string[] = [];
  const rest: string[] = [];
  words.forEach((w, i) => {
    // Only a bare word moves (no comma/slash stuck to it); never a size
    // ("Size 40s") or a look that isn't an age ("Vintage Wash", "90s Style").
    const isEra = ERA_TOKEN.test(w) && !keep.has(i)
      && !(i > 0 && /^size$/i.test(words[i - 1]))
      && !VINTAGE_LOOK.test(words[i + 1] ?? "");
    if (!isEra) rest.push(w);
    else if (!era.some((e) => e.toLowerCase() === w.toLowerCase())) era.push(w);
  });
  const age = (w: string) => Number(/^(vintage|vtg)$/i.test(w));
  era.sort((x, y) => age(y) - age(x));
  return { era, rest };
}

/** Keywords whose words aren't all in the title already (no repeats, no spam). */
export function newKeywords(title: string, keywords: unknown): string[] {
  const have = new Set(norm(title).split(" "));
  const out: string[] = [];
  for (const raw of Array.isArray(keywords) ? keywords : []) {
    const k = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    if (!k || k.length > 30 || /\b(l@@k|wow|rare|must see|htf)\b/i.test(k)) continue;
    const words = norm(k).split(" ").filter(Boolean);
    if (!words.length || words.every((w) => have.has(w))) continue;
    out.push(k);
    for (const w of words) have.add(w);
  }
  return out;
}

const LETTER_SIZE_WORD: Record<string, string> = { XS: "XS", S: "Small", SM: "Small", M: "Medium", MD: "Medium", MED: "Medium", L: "Large", LG: "Large" };

/** "M" → "Medium", "XL" → "Size XL", "32x30" → "Size 32x30". */
export function sizeWords(size: string): string {
  const s = size.replace(/^size\s*/i, "").trim();
  return LETTER_SIZE_WORD[s.toUpperCase()] ?? `Size ${s}`;
}

/**
 * Subject-led title for printed items (Dec 2026, Sel: "it didn't put that
 * it's a Dave Matthews Band and that's important"). Order:
 *   [real brand] Subject · Vintage/era (evidenced) · details (Tie Dye,
 *   Single Stitch, Double Sided, Distressed) · type · Men's/Women's · size ·
 *   color · Made in USA (tag) · blank-tee brand
 * Subject, type and size always stay; the rest is added by importance while
 * it fits 80 chars (the blank brand goes first when space is tight).
 */
function subjectTitle(a: Aspects, ev: TitleEvidence, subject: string): string {
  const brandRaw = first(a, "Brand");
  const brand = brandRaw && !/^unbranded$/i.test(brandRaw) ? brandRaw : null;
  const blank = brand && isBlankBrand(brand) ? brand : null;
  const realBrand = brand && !blank ? brand : null;
  const typeRaw = first(a, "Type", "Product", "Style") ?? "";
  const term = /^t-?shirts?$|^tees?$|graphic tee/i.test(typeRaw.trim())
    ? "T-Shirt"
    : BUYER_TERMS.find(([re]) => re.test(typeRaw.trim()))?.[1](false) ?? typeRaw.replace(/^NFL |^NBA |Men's |Women's /gi, "");
  const dept = first(a, "Department");
  const deptWord = ev.deptWord ? ev.deptWord : dept ? (/^wom/i.test(dept) ? "Women's" : /^men/i.test(dept) ? "Men's" : /^boy/i.test(dept) ? "Boys" : /^girl/i.test(dept) ? "Girls" : null) : null;
  const decade = first(a, "Decade");
  const era = ev.era ?? (decade ? decade.replace(/^19(\d0)s$/, "$1s") : null);
  const pattern = [first(a, "Pattern"), ...(a["Features"] ?? []), ...(a["Accents"] ?? [])].filter(Boolean).join(" ");
  const tieDye = /tie[- ]?dye/i.test(pattern) ? "Tie Dye" : null;
  const doubleSided = /double[- ]sided|back print|front (and|&) back/i.test(pattern) ? "Double Sided" : null;
  const distressed = /distress/i.test(pattern) ? "Distressed" : null;
  const size = first(a, "Size");
  const colorRaw = first(a, "Color");
  const color = colorRaw && !tieDye && !/multi/i.test(colorRaw) ? colorRaw : null;
  const country = first(a, "Country/Region of Manufacture");
  const usa = country && /^(united states|usa|us)$/i.test(country.trim()) ? "Made in USA" : null;
  const subj = realBrand && subject.toLowerCase().startsWith(realBrand.toLowerCase()) ? subject.slice(realBrand.length).trim() || subject : subject;

  // order = where it sits in the title; prio = who gets the space first (lower wins)
  type Part = { text: string; order: number; prio: number };
  const all: Part[] = [];
  const add = (text: string | null | undefined, order: number, prio: number) => { if (text && text.trim()) all.push({ text: text.trim(), order, prio }); };
  add(realBrand, 0, 0);
  add(subj, 1, 0);
  add(term, 7, 0);
  add(size ? sizeWords(size) : null, 9, 0);
  add(ev.vintage ? "Vintage" : null, -2, 2);
  add(era, -1, 2);
  add(tieDye, 5, 3);
  add(deptWord, 8, 4);
  add(ev.singleStitch ? "Single Stitch" : null, 5.1, 5);
  add(doubleSided, 5.2, 6);
  add(distressed, 5.3, 7);
  add(usa, 11, 8);
  add(color, 10, 9);
  add(blank, 12, 10);
  for (const k of newKeywords(all.map((p) => p.text).join(" "), ev.keywords)) add(k, 6, 9.5);

  const render = (ps: Part[]) => [...ps].sort((x, y) => x.order - y.order).map((p) => p.text).join(" ");
  const chosen = all.filter((p) => p.prio === 0);
  // The subject must fit with the type and size: shorten it word by word if needed.
  while (render(chosen).length > TITLE_MAX) {
    const sp = chosen.find((p) => p.order === 1);
    if (!sp || !sp.text.includes(" ")) break;
    sp.text = sp.text.slice(0, sp.text.lastIndexOf(" "));
  }
  for (const p of all.filter((x) => x.prio > 0).sort((x, y) => x.prio - y.prio)) {
    if (render([...chosen, p]).length <= TITLE_MAX) chosen.push(p);
  }
  return eraFirst(fitTitle(deCaps(render(chosen))), brandRaw);
}

export function seoTitle(a: Aspects, ev: TitleEvidence = {}): string {
  if (ev.subject && ev.subject.trim()) return subjectTitle(a, ev, ev.subject.trim());
  const brand = first(a, "Brand");
  const typeRaw = first(a, "Type", "Product", "Style") ?? "";
  const graphic = !!ev.graphic || /graphic/i.test(first(a, "Pattern", "Style") ?? "");
  const term = BUYER_TERMS.find(([re]) => re.test(typeRaw.trim()))?.[1](graphic) ?? typeRaw.replace(/^NFL |^NBA |Men's |Women's /gi, "");
  const dept = first(a, "Department");
  const deptWord = ev.deptWord ? ev.deptWord : dept ? (/^wom/i.test(dept) ? "Women's" : /^men/i.test(dept) ? "Men's" : /^boy/i.test(dept) ? "Boys" : /^girl/i.test(dept) ? "Girls" : null) : null;
  const decade = first(a, "Decade");
  const era = ev.era ?? (decade ? decade.replace(/^19(\d0)s$/, "$1s") : null);
  const num = first(a, "Jersey Number", "Player Number");
  const descriptors = [
    first(a, "Team"),
    first(a, "Player", "Athlete") ? `${first(a, "Player", "Athlete")}${num ? ` #${num.replace(/^#/, "")}` : ""}` : null,
    first(a, "Character"),
    [first(a, "Product Line"), first(a, "Model")].filter(Boolean).join(" ") || null,
    ev.singleStitch ? "Single Stitch" : null,
  ].filter(Boolean) as string[];
  // The label's model/designation goes first among the descriptors, unless the aspects already say it.
  const model = ev.model?.trim();
  if (model && !descriptors.some((d) => norm(d).includes(norm(model)) || norm(model).includes(norm(d)))) descriptors.unshift(model);
  const features = [...(a["Features"] ?? []), ...(a["Theme"] ?? [])].filter((f) => !/^(pockets?|lined)$/i.test(f)).slice(0, 3);
  const size = first(a, "Size", "US Shoe Size");
  const color = first(a, "Color");

  const head = [ev.vintage ? "Vintage" : null, era, brand && !/^unbranded$/i.test(brand) ? brand : null].filter(Boolean) as string[];
  // If a descriptor already names the type ("Detroit Jacket"), don't repeat
  // it; the department then goes with the size ("Men's Size XL").
  const redundant = !!term && descriptors.some((d) => d.toLowerCase().includes(term.toLowerCase()));
  // A spelled-out label size ("Medium Regular", "Large Long") reads fine without "Size".
  const sizeBare = size ? size.replace(/^size\s*/i, "") : "";
  const sizeText = !size ? null : /^(x{0,3}-?(small|large)|medium|petite|tall)\b/i.test(sizeBare) ? sizeBare : `Size ${sizeBare}`;
  const tail = [redundant ? deptWord : null, sizeText, color].filter(Boolean) as string[];
  const core = (redundant ? [] : [deptWord, term]).filter(Boolean) as string[];
  const parts: string[] = [];
  const fits = (extra: string[]) => [...head, ...parts, ...extra, ...core, ...tail].join(" ").length <= TITLE_MAX;
  for (const d of descriptors) if (fits([d])) parts.push(d);
  const featureParts: string[] = [];
  for (const f of features) if ([...head, ...parts, ...core, ...featureParts, f, ...tail].join(" ").length <= TITLE_MAX) featureParts.push(f);
  // Use the rest of the 80 characters for buyer search words (Dec 2026, Sel:
  // "very minimal words"). Each one only if it isn't already in the title.
  for (const k of newKeywords([...head, ...parts, ...core, ...featureParts, ...tail].join(" "), ev.keywords)) {
    if ([...head, ...parts, ...core, ...featureParts, k, ...tail].join(" ").length <= TITLE_MAX) featureParts.push(k);
  }
  return eraFirst(fitTitle(deCaps([...head, ...parts, ...core, ...featureParts, ...tail].join(" "))), brand);
}

/** Same brand however it's written: "Abercrombie and Fitch" = "Abercrombie & Fitch", "Levis" = "Levi's". */
function titleHasBrand(title: string, brand: string): boolean {
  const plain = (s: string) => ` ${s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’.]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim()} `;
  return title.toLowerCase().includes(brand.toLowerCase()) || plain(title).includes(plain(brand));
}

/** Does the title agree with the specifics? Returns problems (empty = good). */
export function titleIssues(title: string, a: Aspects, opts: { subject?: string | null } = {}): string[] {
  const t = title.toLowerCase();
  const out: string[] = [];
  if (!title.trim()) return ["Title is empty."];
  if (title.length > TITLE_MAX) out.push(`Title is over ${TITLE_MAX} characters.`);
  const brand = first(a, "Brand");
  // A blank-tee brand (Gildan, Fruit of the Loom...) may be dropped for space; a real brand may not.
  if (brand && !/^unbranded$/i.test(brand) && !isBlankBrand(brand) && !isSizeLikeBrand(brand) && !titleHasBrand(title, brand)) out.push(`Title doesn't mention the brand (${brand}).`);
  if (opts.subject && !titleHasSubject(title, opts.subject)) out.push(`Title tip: buyers search for “${subjectKey(opts.subject)}” (printed on the item) — put it first in the title.`);
  const size = first(a, "Size");
  const sizeWord = size ? LETTER_SIZE_WORD[size.replace(/^size\s*/i, "").trim().toUpperCase()] : undefined;
  if (size && !(sizeWord && t.includes(sizeWord.toLowerCase())) && !new RegExp(`(^|\\s|size\\s|sz\\.?)${size.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(t)) out.push(`Title doesn't show the size (${size}).`);
  if (/\b([A-Z]{5,})\b/.test(title.replace(/\b(NFL|NBA|MLB|NHL|NCAA|WNBA|NASA|UCLA)\b/g, ""))) out.push("Title has ALL-CAPS words.");
  if (/\b(l@@k|wow|rare|must see)\b/i.test(title)) out.push("Title has filler/spam words.");
  return out;
}

/**
 * Quality check for any title (the AI's own, a fallback, an old draft): if
 * the printed subject is missing, put it first and drop a blank-tee brand to
 * make room. Titles that already have it come back unchanged.
 */
export function ensureSubjectInTitle(title: string, subject: string | null | undefined, brand?: string | null): string {
  const subj = (subject ?? "").trim();
  if (!subj || titleHasSubject(title, subj)) return eraFirst(title, brand);
  let rest = title;
  if (brand && isBlankBrand(brand)) rest = rest.replace(new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), " ");
  return eraFirst(fitTitle(deCaps(`${subj} ${rest}`.replace(/\s+/g, " ").trim())), brand);
}
