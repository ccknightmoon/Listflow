// "Clean up listings" (Jan 1, 2027). Finds what's wrong on live listings,
// most of them made in the eBay app before Listflow: no brand, a child's
// size sold as an adult's, a size that says one thing in the title and
// another in eBay's Size field, women's items under Men (and the reverse),
// sweatshirts filed under Sweaters. Pure rules, tested on Sel's real titles;
// listing-cleanup-server.ts reads photos and talks to eBay.
//
// Rules: the tag decides, never the look and never the print. Anything the
// tag doesn't settle is shown unticked or only pointed out. Price, quantity,
// photos, description and policies are never part of a fix.
import { isKidsDepartment, isKidsPath, kidsTag, kidsTitle, plainKidsSize, type KidsTag } from "@/lib/kids-tag";
import { checkTagSize } from "@/lib/size-line";
import { effectiveMode, letterSize, mapSizeForDef } from "@/lib/size-mapping";
import { fixNeeds, isMissingBrand, isMissingSize } from "@/lib/listing-refresh";
import { isSizeLikeBrand, titleCaseWords } from "@/lib/title-subject";
import { highRiskBrand } from "@/lib/brand-watch";
import type { AspectDef, Aspects } from "@/lib/item-specifics";

export type FixKind = "kids" | "size" | "who" | "kind" | "brand" | "noSize";
/** Worst first: an item with several problems is shown under the first. */
export const KIND_ORDER: FixKind[] = ["kids", "size", "who", "kind", "brand", "noSize"];
export const KIND_LABEL: Record<FixKind, { title: string; why: string }> = {
  kids: { title: "Kids' sizes sold as adult", why: "A buyer could get something far too small, and parents can't find it." },
  size: { title: "Title and eBay size don't match", why: "The title says one size and eBay's Size field another. That's how returns start." },
  who: { title: "Men's and women's mixed up", why: "The title says one, the eBay category the other." },
  kind: { title: "Wrong eBay category", why: "Sweatshirts and jackets filed under Sweaters don't show when buyers browse the right category." },
  brand: { title: "Missing brand", why: "Buyers filter by brand. Without one, the item drops out of those searches." },
  noSize: { title: "Missing size", why: "Buyers filter by size. Without one, the item drops out of those searches." },
};

/** One live listing, as eBay (or Listflow's copy of it) has it. */
export interface CleanItem {
  title: string;
  categoryId: string | null;
  categoryPath: string | null;
  aspects: Aspects;
  noTag?: boolean;
}

/** What the AI read off the tag photo. */
export interface TagRead {
  brand: string;
  size: string;
  sizeLine: string;
  tagText: string;
  /** The brand on the tag is clearly readable. */
  clear: boolean;
  /** Who the tag (or the cut) says it's for. */
  madeFor: "men" | "women" | "kids" | "";
  /** A tag was found in the photos at all. */
  seen: boolean;
  /** Main fiber of the outside fabric, from the care tag ("Nylon"). */
  material: string;
}

export interface Fix {
  title?: string;
  category?: { id: string; path: string };
  /** eBay item specifics to set; null = take it off. */
  set: Record<string, string[] | null>;
}

const tidy = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");
const pathOf = (i: Pick<CleanItem, "categoryPath">) => (i.categoryPath ?? "").replace(/\s*[:>]\s*/g, " > ");
export function aspect(a: Aspects, name: string): string {
  const k = Object.keys(a).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? tidy(a[k]?.[0]) : "";
}

const MENS_PATH = /(^|> )Men('s)?( |$)/;
const WOMENS_PATH = /(^|> )Women('s)?( |$)/;
type Side = "men" | "women";
export function sideOf(path: string): Side | null {
  if (isKidsPath(path)) return null;
  const w = WOMENS_PATH.test(path), m = MENS_PATH.test(path);
  return w === m ? null : w ? "women" : "men";
}

// ------------------------------------------------------------ title words --

const LETTERS = "(?:x{1,4}-?(?:small|large)|small|medium|large|x{1,4}[sl]|[2-5]\\s?x{1,2}l?|[2-5]xl|s|m|l)";
const TITLE_SIZE = new RegExp(`(^|[\\s(/,])(${LETTERS})(?=$|[\\s),/])`, "gi");
/** "Big L", "M & M", "L & M": letters that aren't a size. */
const NOT_SIZE = /(?:big|notorious|ll|&)\s*$/i;

/** The last letter size in the title ("... Tee Men's XL"), or null. */
export function titleSize(title: string): { raw: string; size: string; index: number } | null {
  let out: { raw: string; size: string; index: number } | null = null;
  for (const m of title.matchAll(TITLE_SIZE)) {
    const index = (m.index ?? 0) + m[1].length;
    if (NOT_SIZE.test(title.slice(0, index)) || /^\s*&/.test(title.slice(index + m[2].length))) continue;
    // "L/XL" is a range, not two sizes: nothing to compare.
    if (title[index - 1] === "/" || title[index + m[2].length] === "/") { out = null; continue; }
    const size = letterSize(m[2].replace(/\s+/g, ""));
    if (size) out = { raw: m[2], size, index };
  }
  return out;
}

/** The same title with its size word changed. */
export function swapTitleSize(title: string, to: string): string {
  const at = titleSize(title);
  if (!at) return title;
  return `${title.slice(0, at.index)}${to}${title.slice(at.index + at.raw.length)}`;
}

const MENS = /(^|[^\w])(men'?s?|mens|man'?s)(?![\w'])/i;
const WOMENS = /(^|[^\w])(women'?s?|womens|ladies|woman'?s)(?![\w'])/i;
const plainQuotes = (t: string) => t.replace(/[’‘]/g, "'");

/** A child's size written in the title, next to the size. `loose` = a kids' word is there, but it may be the print. */
export function titleKids(title: string): { tag: KidsTag; size: string } | "loose" | null {
  const t = plainQuotes(title);
  if (MENS.test(t) || WOMENS.test(t) || /\badults?\b/i.test(t)) return null;
  const WHO = "(youth|kids?'?|boys?'?|girls?'?|toddler'?s?)";
  const SIZE = `(?:${LETTERS}|\\d{1,2}(?:\\s?[-/]\\s?\\d{1,2})?)`;
  const before = t.match(new RegExp(`\\b${WHO}\\s+(?:sizes?\\s+|sz\\s+)?(${SIZE})(?=$|[\\s),])`, "i"));
  const after = t.match(new RegExp(`(?:^|\\s)(${SIZE})\\s*\\(?${WHO}(?=$|[\\s),])`, "i"));
  const shoe = t.match(/\bsz?\s*([1-7](?:\.5)?)\s?y\b/i);
  const word = before?.[1] ?? after?.[2];
  const size = before?.[2] ?? after?.[1];
  // "Girls 90s", "Boys 2 Men": a number alone only counts after the word "size".
  const okNumber = !size || !/^\d+$/.test(size) || /\bsizes?\b|\bsz\b/i.test(before?.[0] ?? "");
  if (word && size && okNumber) {
    const k = kidsTag({ tag: { size: `${word} ${size}` } });
    if (k) return { tag: k, size: plainKidsSize(size) };
  }
  if (shoe) return { tag: { department: "Boys", word: "Youth" }, size: shoe[1] };
  return /\b(youth|kids?|toddler)\b/i.test(t) ? "loose" : null;
}

const SWEATSHIRT = /\b(sweat\s?shirts?|hoodies?|hooded|hoody)\b/i;
const JACKET = /\b(jackets?|coats?|windbreakers?|parkas?)\b/i;
const SWEATERISH = /\b(sweaters?|knit(ted)?|cardigans?|wool|cashmere|cable)\b/i;
const TEE = /\b(t-?shirts?|tees?)\b/i;

/** Sweatshirt / jacket filed under Sweaters, sweatshirt filed under T-Shirts. */
export function wrongKind(title: string, path: string): "sweatshirt" | "jacket" | null {
  const leaf = path.split(" > ").pop() ?? "";
  const sweaters = /^sweaters$/i.test(leaf), tees = /^t-shirts$/i.test(leaf);
  if (!sweaters && !tees) return null;
  const s = SWEATSHIRT.test(title), j = JACKET.test(title);
  // A title that names both kinds, or a knit, could be either: left alone.
  if (SWEATERISH.test(title) || TEE.test(title) || (s && j)) return null;
  if (s) return "sweatshirt";
  return j && sweaters ? "jacket" : null;
}

// ------------------------------------------------------------- what's wrong --

/** Categories where a letter/number Size field is expected. */
const WEARABLE = /clothing|shoes|hoodies|shirts|jackets|pants|jeans|sweaters|activewear|uniforms/i;
const NO_SIZE_LEAF = /\b(bags?|handbags?|wallets?|accessories|ties|hats|jewelry|patches|watches)\b/i;

export function findProblems(i: CleanItem): FixKind[] {
  const path = pathOf(i);
  const side = sideOf(path);
  const title = plainQuotes(i.title);
  const out = new Set<FixKind>();
  const kids = titleKids(title);
  if (side && kids) out.add("kids");
  // Department says kids while the category is an adult one.
  if (side && /^(boys?|girls?|kids|youth|toddler|unisex kids)$/i.test(aspect(i.aspects, "Department"))) out.add("kids");
  const t = titleSize(title), have = letterSize(aspect(i.aspects, "Size"));
  if (side && !out.has("kids") && t && have && /^[\dx]*[sml]$/i.test(have) && t.size !== have && !/\b(tag|tagged|fits|labell?ed)\b/i.test(title) && isPlainLetter(aspect(i.aspects, "Size"))) out.add("size");
  if (side && kids === null) {
    const m = MENS.test(title), w = WOMENS.test(title);
    if (m !== w && (w ? "women" : "men") !== side) out.add("who");
  }
  if (wrongKind(title, path)) out.add("kind");
  const needs = fixNeeds({ brand: null, size: null, item_specifics: { aspects: i.aspects } });
  if (!i.noTag) {
    if (needs.brand) out.add("brand");
    if (needs.size && side && WEARABLE.test(path) && !NO_SIZE_LEAF.test(path.split(" > ").pop() ?? "")) out.add("noSize");
  }
  return KIND_ORDER.filter((k) => out.has(k));
}
/** "XL", "2XL", "Large": not "XL/2XL", "32", "LT" or "Big 2X" (those need a person). */
const isPlainLetter = (s: string) => new RegExp(`^${LETTERS}$`, "i").test(s.trim());

/**
 * Only the category is wrong and the title says it all: no photo read, no AI
 * cost. (A jacket is read: eBay asks for its outside fabric, and only the
 * care tag can say.)
 */
export const needsPhotos = (problems: FixKind[], title = "") => problems.some((p) => p !== "kind") || (problems.includes("kind") && !SWEATSHIRT.test(title));

// ------------------------------------------------------------- categories --

const ROOT = "Clothing, Shoes & Accessories";
const M = `${ROOT} > Men > Men's Clothing`, W = `${ROOT} > Women > Women's Clothing`, B = `${ROOT} > Kids > Boys > Boys' Clothing (Sizes 4 & Up)`;
type Garment = "tee" | "polo" | "shirt" | "hoodie" | "jacket" | "sweater" | "jeans" | "pants" | "shorts" | "shoes";
/** eBay US leaf categories (each one is in use on Sel's live listings; women's shorts isn't, so it goes through the category search). */
const CATS: Record<Side | "Boys", Partial<Record<Garment, { id: string; path: string }>>> = {
  men: {
    tee: { id: "15687", path: `${M} > Shirts > T-Shirts` }, polo: { id: "185101", path: `${M} > Shirts > Polos` },
    shirt: { id: "57990", path: `${M} > Shirts > Casual Button-Down Shirts` }, hoodie: { id: "155183", path: `${M} > Activewear > Hoodies & Sweatshirts` },
    jacket: { id: "57988", path: `${M} > Coats, Jackets & Vests` }, sweater: { id: "11484", path: `${M} > Sweaters` },
    jeans: { id: "11483", path: `${M} > Jeans` }, pants: { id: "57989", path: `${M} > Pants` }, shorts: { id: "15689", path: `${M} > Shorts` },
  },
  women: {
    tee: { id: "53159", path: `${W} > Tops` }, polo: { id: "53159", path: `${W} > Tops` }, shirt: { id: "53159", path: `${W} > Tops` },
    hoodie: { id: "155226", path: `${W} > Activewear > Hoodies & Sweatshirts` }, jacket: { id: "63862", path: `${W} > Coats, Jackets & Vests` },
    sweater: { id: "63866", path: `${W} > Sweaters` }, jeans: { id: "11554", path: `${W} > Jeans` }, pants: { id: "63863", path: `${W} > Pants` },
  },
  Boys: {
    tee: { id: "260966", path: `${B} > Tops, Shirts & T-Shirts` }, polo: { id: "260966", path: `${B} > Tops, Shirts & T-Shirts` }, shirt: { id: "260966", path: `${B} > Tops, Shirts & T-Shirts` },
    hoodie: { id: "57916", path: `${B} > Sweatshirts & Hoodies` }, jacket: { id: "51933", path: `${B} > Outerwear` },
    jeans: { id: "77475", path: `${B} > Jeans` }, pants: { id: "260969", path: `${B} > Activewear > Activewear Pants` }, shorts: { id: "15615", path: `${B} > Shorts` },
    shoes: { id: "155202", path: `${ROOT} > Kids > Unisex Kids > Unisex Kids' Shoes` },
  },
};

/** What it is, from the title first, else from the category it's in now. */
export function garmentOf(title: string, path: string): Garment | null {
  const leaf = path.split(" > ").pop() ?? "";
  // No simple pair of categories for these: eBay's own category search decides.
  if (/\b(dress|skirt|romper|jumpsuit|swim\w*|bikini|bra|socks?|hats?|caps?|beanies?|bags?|belts?|ties?)\b/i.test(title)) return null;
  const from = (s: string): Garment | null =>
    /\b(sneakers?|shoes?|boots?|cleats)\b/i.test(s) ? "shoes"
    : SWEATSHIRT.test(s) ? "hoodie"
    : /\b(shorts)\b/i.test(s) ? "shorts"
    : /\b(jeans)\b/i.test(s) ? "jeans"
    : /\b(pants|sweatpants|joggers|trousers|leggings)\b/i.test(s) ? "pants"
    : JACKET.test(s) || /\bvests?\b/i.test(s) ? "jacket"
    : /\b(sweaters?|cardigans?)\b/i.test(s) ? "sweater"
    : /\bpolos?\b(?!\s+(ralph|sport|jeans|assn|boys?|girls?))/i.test(s) ? "polo"
    : TEE.test(s) ? "tee"
    : /\b(button[- ]?(down|up)|shirts?)\b/i.test(s) ? "shirt"
    : null;
  return from(title) ?? from(leaf) ?? (/^tops$/i.test(leaf) ? "tee" : null);
}

// --------------------------------------------------------------- the fix --

export interface Draftish {
  kind: FixKind;
  sure: boolean;
  title?: string;
  /** Category to move to; "search" = ask eBay's category search (girls', women's shorts). */
  category?: { id: string; path: string } | { search: "Girls" | "Women" | "Men" | "Boys" };
  brand?: string;
  size?: string;
  department?: string;
  type?: string;
  material?: string;
  notes: string[];
}
/** Nothing certain to suggest: why, for the "check by hand" list. */
export interface Look { kind: FixKind; look: string }

/** The brand on the tag, if it's really a brand. */
export function tagBrand(read: TagRead | null): string {
  const b = tidy(read?.brand).replace(/[®™©]/g, "").trim().slice(0, 65);
  if (!b || isMissingBrand(b) || isSizeLikeBrand(b) || !/[a-z]{2}/i.test(b)) return "";
  if (/^(made in|rn\s?\d|ca\s?\d|100%|machine wash|cotton|polyester)/i.test(b)) return "";
  return b;
}

/**
 * What to change on one listing. `read` is null when no photo was read.
 * Returns null when nothing is wrong or nothing could be found out.
 */
export function decide(i: CleanItem, read: TagRead | null): Draftish | Look | null {
  const title = tidy(plainQuotes(i.title));
  const path = pathOf(i);
  const side = sideOf(path);
  const problems = findProblems(i);
  const line = [read?.sizeLine, read?.size].filter(Boolean).join(" | ");
  const fromTag = read?.seen ? kidsTag({ tag: { size: read.size, sizeLine: read.sizeLine }, tagText: read.tagText }) : null;
  const notes: string[] = [];
  const parts: Draftish[] = [];
  let look: Look | null = null;

  // 1. Kids.
  const fromTitle = titleKids(title);
  // The eBay app files youth sizes under "Teens" in the adult categories.
  const dept = aspect(i.aspects, "Department");
  const kidsDept = isKidsDepartment(dept) || /^teens$/i.test(dept);
  const strict = fromTitle && fromTitle !== "loose" ? fromTitle : null;
  const adultTag = !!read?.seen && /\b(adults?|men'?s|women'?s|ladies)\b/i.test(line);
  const kid = side && !adultTag ? fromTag ?? strict?.tag ?? null : null;
  if (kid) {
    const soldAsAdult = MENS.test(title) || WOMENS.test(title);
    const girls = side === "women" || kid.department === "Girls";
    const who: "Boys" | "Girls" = girls ? "Girls" : "Boys";
    const size = strict?.size || plainKidsSize(read?.size ?? "") || aspect(i.aspects, "Size");
    const tagSays = fromTag ? plainKidsSize(read!.size) : "";
    const agree = !strict || !tagSays || sameSize(strict.size, tagSays);
    const g = garmentOf(title, path);
    const said = { department: who, word: kid.word } as KidsTag;
    parts.push({
      kind: "kids",
      // Sold as an adult size on purpose ("Men's M, tag Youth XL") is the seller's call.
      sure: !soldAsAdult && agree && (!!fromTag || (!!strict && kidsDept)),
      ...(strict ? {} : { title: kidsTitle(title, said) }),
      category: who === "Boys" && g && CATS.Boys[g] ? CATS.Boys[g]! : g === "shoes" ? CATS.Boys.shoes! : { search: who },
      department: who,
      size,
      notes: [
        fromTag ? "The tag says it's a child's size." : "The title says it's a child's size.",
        ...(soldAsAdult ? ["The title sells it as an adult size. Leave it if that's on purpose."] : []),
        ...(agree ? [] : [`The title says ${strict!.size}, the tag says ${tagSays}.`]),
      ],
    });
  } else if (problems.includes("kids") && !adultTag && (kidsDept || !read?.seen)) {
    // "Kids Are My Business" on an adult tee: a tag that says nothing about kids settles it.
    look = { kind: "kids", look: kidsDept ? "Marked as a child's item but in an adult category, and no child's size could be read." : "The title mentions kids, the category is for adults, and no tag could be read." };
  }

  // 2. Title size against eBay's Size field. Only the tag can say which is right.
  const t = titleSize(title);
  const have = letterSize(aspect(i.aspects, "Size"));
  if (!kid && problems.includes("size") && t && have) {
    const c = checkTagSize(read?.size ?? "", line);
    const tag = c.conflict ? null : letterSize(c.size ?? read?.size ?? "");
    if (!tag) look ??= { kind: "size", look: `The title says ${t.size}, eBay's Size says ${have}, and the tag couldn't be read.` };
    else if (tag === have) parts.push({ kind: "size", sure: true, title: swapTitleSize(title, tag), notes: [`The tag says ${tag}, so the title was wrong.`] });
    else parts.push({ kind: "size", sure: tag === t.size, size: tag, ...(tag === t.size ? {} : { title: swapTitleSize(title, tag) }), notes: [`The tag says ${tag}${tag === t.size ? ", like the title" : `; the title says ${t.size}`}.`] });
  }

  // 3. Men's / women's.
  if (!kid && side && problems.includes("who")) {
    const want: Side = WOMENS.test(title) ? "women" : "men";
    const g = garmentOf(title, path);
    const other = read?.madeFor && read.madeFor !== "kids" && read.madeFor !== want;
    parts.push({
      kind: "who",
      sure: read?.madeFor === want,
      category: (g && CATS[want][g]) || { search: want === "women" ? "Women" : "Men" },
      department: want === "women" ? "Women" : "Men",
      notes: [`The title says ${want}'s, the category is ${side}'s.`, ...(other ? [`The photos look ${read!.madeFor}'s, so check this one.`] : [])],
    });
  }

  // 4. Wrong kind of category.
  const wk = wrongKind(title, path);
  if (!kid && wk && side && !parts.some((p) => p.category)) {
    const c = CATS[side][wk === "sweatshirt" ? "hoodie" : "jacket"]!;
    parts.push({ kind: "kind", sure: true, category: c, type: wk === "jacket" ? "Jacket" : /\bhood/i.test(title) ? "Hoodie" : "Sweatshirt", notes: [`The title says ${wk}, the category is ${path.split(" > ").pop()}.`] });
  }

  // 5. Brand and size that nobody filled in.
  const b = tagBrand(read);
  if (problems.includes("brand") && b) {
    const risky = highRiskBrand(b);
    parts.push({ kind: "brand", sure: !!read?.clear && !risky, brand: b, notes: risky ? [`${risky} is often faked, and this was listed without a brand. Only add it if you're sure it's genuine.`] : read?.clear ? [] : ["The tag is hard to read. Check the photo."] });
  }
  if (!kid && problems.includes("noSize") && read?.size && !isMissingSize(read.size)) {
    const c = checkTagSize(read.size, line);
    if (!c.conflict) parts.push({ kind: "noSize", sure: !!read.clear, size: c.size ?? read.size, notes: [] });
  }

  if (!parts.length) return look;
  const sure = parts.every((p) => p.sure);
  // A doubtful part never rides along with certain ones: the certain ones are
  // offered, the doubt is said in words.
  const use = sure ? parts : parts.filter((p) => p.sure).length ? parts.filter((p) => p.sure) : parts;
  const left = parts.filter((p) => !use.includes(p));
  if (left.length) notes.push(...left.flatMap((p) => p.notes.length ? p.notes : [`Also check the ${KIND_LABEL[p.kind].title.toLowerCase()}.`]));
  if (look) notes.push(look.look);
  const merged: Draftish = { kind: KIND_ORDER.find((k) => use.some((p) => p.kind === k))!, sure: use.every((p) => p.sure), notes: [...use.flatMap((p) => p.notes), ...notes] };
  for (const p of use) {
    for (const k of ["title", "category", "brand", "size", "department", "type"] as const) if (merged[k] === undefined && p[k] !== undefined) (merged as unknown as Record<string, unknown>)[k] = p[k];
  }
  if (merged.category && !merged.type) {
    const g = garmentOf(title, path);
    if (g === "hoodie") merged.type = /\bhood/i.test(title) ? "Hoodie" : "Sweatshirt";
    if (g === "jacket" && JACKET.test(title)) merged.type = "Jacket";
  }
  if (merged.category && read?.material) merged.material = tidy(read.material).slice(0, 65);
  return merged;
}

const sameSize = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase() || (!!letterSize(a) && letterSize(a) === letterSize(b));

/** eBay's own spelling when it knows the brand ("GILDAN" → "Gildan"), else the tag's, without shouting. */
export function brandSpelling(brand: string, def: Pick<AspectDef, "values"> | undefined): string {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const hits = (def?.values ?? []).filter((v) => n(v) === n(brand));
  if (hits.length) return hits.find((v) => v === brand) ?? hits.find((v) => /[a-z]/.test(v)) ?? hits[0];
  return brand.length > 4 && brand === brand.toUpperCase() && /[A-Z]{4}/.test(brand) ? titleCaseWords(brand) : brand;
}

/** Fabric fields eBay asks for in some categories. Only the care tag fills them, never the old Material (the eBay app put "Cotton" on nylon jackets). */
const FABRIC = /^(outer shell material|material|upper material)$/i;

/**
 * The exact fields to send, checked against the (new) category's own lists.
 * `defs` are for the category the item ends up in.
 */
export function buildFix(i: CleanItem, d: Draftish, category: { id: string; path: string } | null, defs: AspectDef[]): { fix: Fix } | { look: string } {
  const def = (name: string) => defs.find((x) => x.name.toLowerCase() === name.toLowerCase());
  const set: Fix["set"] = {};
  const put = (name: string, v: string) => { if (aspect(i.aspects, name) !== v) set[def(name)?.name ?? name] = [v]; };
  if (d.brand) put("Brand", brandSpelling(d.brand, def("Brand")));
  if (d.size) {
    const sd = def("Size");
    const strict = !!sd && effectiveMode(sd) === "SELECTION_ONLY";
    const v = strict ? (sd!.values.find((x) => x.toLowerCase() === d.size!.toLowerCase().replace(/\s*[-/]\s*/, "-")) ?? mapSizeForDef(d.size, sd!, { brand: d.brand ?? aspect(i.aspects, "Brand") })?.value) : d.size;
    if (v) put("Size", v);
    else if (d.kind === "noSize" && !d.brand) return { look: `The tag says ${d.size}, which isn't on eBay's size list for this category.` };
    else if (d.kind === "size" || d.kind === "kids") return { look: `eBay has no size ${d.size} in that category. Fix it by hand.` };
  }
  if (category) {
    const allowed = (name: string, v: string) => { const x = def(name); return !x || x.mode !== "SELECTION_ONLY" || x.values.includes(v); };
    const dep = def("Department");
    if (dep && d.department) put("Department", allowed("Department", d.department) ? d.department : dep.values.find((v) => /^unisex/i.test(v)) ?? d.department);
    if (d.type) {
      const v = def("Type")?.values.find((x) => x.toLowerCase() === d.type!.toLowerCase());
      if (v) put("Type", v);
    }
    // Anything the new category has a fixed list for and doesn't allow comes off.
    for (const [name, vals] of Object.entries(i.aspects)) {
      const x = def(name);
      if (!x || set[x.name] !== undefined || name.toLowerCase() === "size") continue;
      if (x.mode === "SELECTION_ONLY" && !vals.every((v) => x.values.includes(v))) set[name] = null;
    }
    const size = set.Size?.[0] ?? aspect(i.aspects, "Size");
    const sd = def("Size");
    if (size && sd && effectiveMode(sd) === "SELECTION_ONLY" && !sd.values.includes(size)) {
      const m = mapSizeForDef(size, sd);
      if (!m) return { look: `Size ${size} isn't on eBay's list in the right category. Fix it by hand.` };
      set.Size = [m.value];
    }
    const after = applySet(i.aspects, set);
    const missing: string[] = [];
    for (const x of defs.filter((y) => y.required)) {
      if (aspect(after, x.name)) continue;
      if (x.name === "Size Type" && x.values.includes("Regular") && /^(x{0,2}[sl]|m|2xl|2xs)$/i.test(size)) { set[x.name] = ["Regular"]; continue; }
      const v = FABRIC.test(x.name) && d.material ? x.values.find((y) => y.toLowerCase() === d.material!.toLowerCase()) : undefined;
      if (v) set[x.name] = [v];
      else missing.push(x.name);
    }
    if (missing.length) return { look: `eBay also asks for ${missing.join(" and ")} in the right category. Open it to fill that in.` };
  }
  const fix: Fix = { set };
  if (d.title && d.title !== i.title) {
    if (d.title.length > 80) return { look: "The corrected title is over eBay's 80 characters. Fix it by hand." };
    fix.title = d.title;
  }
  if (category && category.id !== i.categoryId) fix.category = category;
  if (!fix.title && !fix.category && !Object.keys(set).length) return { look: "Nothing to change was found." };
  return { fix };
}

/** The specifics with the changes in place. Every other specific stays exactly as eBay has it. */
export function applySet(a: Aspects, set: Fix["set"]): Aspects {
  const out: Aspects = { ...a };
  for (const [name, v] of Object.entries(set)) {
    for (const k of Object.keys(out)) if (k.toLowerCase() === name.toLowerCase()) delete out[k];
    if (v) out[name] = v;
  }
  return out;
}

/** Today's values of exactly the fields a fix touches. */
export function valuesOf(i: CleanItem, fix: Fix): Fix {
  const set: Fix["set"] = {};
  for (const name of Object.keys(fix.set)) {
    const k = Object.keys(i.aspects).find((x) => x.toLowerCase() === name.toLowerCase());
    set[name] = k ? i.aspects[k] : null;
  }
  return {
    ...(fix.title !== undefined ? { title: i.title } : {}),
    ...(fix.category ? { category: { id: i.categoryId ?? "", path: i.categoryPath ?? "" } } : {}),
    set,
  };
}

const eq = (a: string[] | null | undefined, b: string[] | null | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Fields where eBay no longer has `expected` (edited there since). A field already at `target` is fine. */
export function movedOn(live: CleanItem, expected: Fix, target: Fix): string[] {
  const now = valuesOf(live, target);
  const out: string[] = [];
  if (target.title !== undefined && now.title !== expected.title && now.title !== target.title) out.push("title");
  if (target.category && now.category!.id !== expected.category?.id && now.category!.id !== target.category.id) out.push("category");
  for (const k of Object.keys(target.set)) if (!eq(now.set[k], expected.set[k]) && !eq(now.set[k], target.set[k])) out.push(k);
  return out;
}
/** eBay already has everything the fix would set. */
export function alreadyThere(live: CleanItem, target: Fix): boolean {
  const now = valuesOf(live, target);
  return (target.title === undefined || now.title === target.title) && (!target.category || now.category!.id === target.category.id) && Object.keys(target.set).every((k) => eq(now.set[k], target.set[k]));
}

const short = (path: string) => pathOf({ categoryPath: path }).split(" > ").filter((x, n, all) => x !== ROOT && !(all.length > 3 && /^(Men|Women|Activewear|Shirts|Boys|Girls)$/.test(x))).slice(-2).join(" › ");

/** "Brand", "Unbranded", "Hanes": the lines on the card. */
export function fixLines(fix: Fix, before: Fix): Array<{ field: string; from: string; to: string }> {
  const out: Array<{ field: string; from: string; to: string }> = [];
  for (const k of ["Brand", "Size"]) if (fix.set[k] !== undefined) out.push({ field: k, from: before.set[k]?.[0] || "blank", to: fix.set[k]?.[0] ?? "taken off" });
  if (fix.category) out.push({ field: "Category", from: short(before.category?.path ?? "") || "now", to: short(fix.category.path) });
  if (fix.title !== undefined) out.push({ field: "Title", from: before.title ?? "", to: fix.title });
  for (const [k, v] of Object.entries(fix.set)) if (k !== "Brand" && k !== "Size") out.push({ field: k, from: before.set[k]?.join(", ") || "blank", to: v?.join(", ") ?? "taken off" });
  return out;
}

/** eBay's refusal in plain words. */
export function plainRefusal(msg: string): string {
  if (/best offer|offer.*(pending|active|sent)|pending offer/i.test(msg)) return "A buyer has an open offer on this item, and eBay locks it until the offer ends. Try again in a day or two.";
  if (/auction|bid/i.test(msg)) return "eBay doesn't allow this change while it's an auction with bids.";
  return msg;
}

