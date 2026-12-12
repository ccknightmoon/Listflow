// What a buyer actually searches for on a printed garment: the SUBJECT of the
// graphic (band/artist + tour/album + year, movie/TV/character, team, event,
// place, company), read from the print itself. Blank-tee brands (Fruit of the
// Loom, Gildan, Hanes, ...) are just the shirt the print went on: they must
// never push the subject out of the title (Dec 2026: a "DAVE MATTHEWS BAND /
// STAND UP 2005" tie-dye tee was titled from its Fruit of the Loom tag).
import type { Aspects } from "@/lib/item-specifics";

/** Blank/basics makers whose tag says nothing about the print. Lower-case, compared loosely. */
const BLANK_BRANDS = [
  "fruit of the loom", "gildan", "hanes", "anvil", "delta", "delta pro weight", "delta apparel", "port & company", "port and company",
  "port authority", "jerzees", "tultex", "comfort colors", "bella canvas", "bella + canvas", "next level", "next level apparel",
  "alstyle", "alstyle apparel", "aaa", "oneita", "screen stars", "signal", "sport-tek", "spree", "velva sheen", "stedman",
  "murina", "lee sport", "jerzees super sweats", "hanes beefy", "hanes beefy-t", "gildan heavy cotton", "gildan ultra cotton",
  "fruit of the loom best", "fotl", "american apparel", "district", "district made", "independent trading co", "lat", "rabbit skins",
  "continental", "russell athletic", "russell",
];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9&+ ]/g, " ").replace(/\s+/g, " ").trim();
const BLANK_SET = new Set(BLANK_BRANDS.map(norm));

/**
 * A "brand" that is really a size label read off the tag ("XXX", "XL",
 * "2X", "3XL", "Size L", "38", "OSFA"). Dec 12: Sel's 3XL tee got Brand
 * "XXX" and a false "title doesn't mention the brand" warning.
 */
export function isSizeLikeBrand(brand: string | null | undefined): boolean {
  const b = (brand ?? "").trim().toUpperCase().replace(/[.\s]+/g, " ");
  if (!b) return false;
  return /^(SIZE )?(X{1,6}|X{0,6}[SL]|[2-9]?X{1,2}L?|[2-9]X|S|M|L|XS|SM|MD|LG|MED|SMALL|MEDIUM|LARGE|EXTRA LARGE|OSFA|OS|ONE SIZE|\d{1,3}([X\/ ]\d{1,3})?)( (TALL|T|BIG|REG|REGULAR|PETITE|P))?$/.test(b);
}

export function isBlankBrand(brand: string | null | undefined): boolean {
  const b = norm(brand ?? "");
  if (!b) return false;
  if (BLANK_SET.has(b)) return true;
  // "Fruit of the Loom Heavy Cotton", "Hanes Beefy T" ...
  return BLANK_BRANDS.some((x) => x.length > 4 && b.startsWith(`${norm(x)} `));
}

const SMALL = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to", "vs", "with"]);
const KEEP = new Set(["NFL", "NBA", "MLB", "NHL", "NCAA", "USA", "UK", "AC/DC", "DMB", "UFC", "WWE", "WWF", "NASA", "MTV", "TV", "II", "III", "IV", "DJ", "MC", "LA", "NYC", "NY", "USMC", "BMX"]);

/** "DAVE MATTHEWS BAND" → "Dave Matthews Band"; keeps years, acronyms we know, "&". */
export function titleCaseWords(s: string): string {
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => {
      const core = w.replace(/[^A-Za-z0-9/&']/g, "");
      if (KEEP.has(core.toUpperCase()) && core === core.toUpperCase()) return w;
      const lower = w.toLowerCase();
      if (i > 0 && SMALL.has(lower.replace(/[^a-z]/g, ""))) return lower;
      // keep mixed case the print already uses (e.g. "McDonald's", "iPhone")
      if (/[a-z]/.test(w) && /[A-Z]/.test(w.slice(1))) return w;
      return lower.replace(/(^|[-/(])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
    })
    .join(" ");
}

const JUNK = /(©|\(c\)|®|™|all rights reserved|www\.|https?:|\.com\b|licensed|official product|made in|printed in|\brn\s?\d)/i;

/** Printed text split into its lines/blocks, junk (copyright lines, URLs) dropped, de-duplicated. */
export function printedSegments(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of (text ?? "").split(/\s*(?:\/|\n|\||;|•|·|\s-\s)\s*/)) {
    const seg = raw.replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
    if (!seg || JUNK.test(seg)) continue;
    // a long list of cities/dates (tour back print) isn't a title phrase
    if ((seg.match(/,/g) ?? []).length >= 3) continue;
    if (!/[A-Za-z0-9]/.test(seg)) continue;
    if (out.some((o) => o.toLowerCase() === seg.toLowerCase())) continue;
    out.push(seg);
  }
  return out;
}

export const SUBJECT_MAX = 50;

/** Fit segments in order up to `max` chars (first one cut at a word boundary if it alone is too long). */
function fitSegments(segs: string[], max: number): string {
  const parts: string[] = [];
  for (const s of segs) {
    const next = [...parts, s].join(" ");
    if (next.length <= max) parts.push(s);
    else if (!parts.length) {
      const words = s.split(" ");
      let acc = "";
      for (const w of words) {
        if ((acc ? `${acc} ${w}` : w).length > max) break;
        acc = acc ? `${acc} ${w}` : w;
      }
      if (acc) parts.push(acc);
      break;
    } else break;
  }
  return parts.join(" ");
}

const first = (a: Aspects, ...names: string[]) => names.map((n) => a[n]?.[0]).find((v) => !!v && v.trim()) ?? null;

/**
 * The title subject, in priority order: the vision step's own "subject",
 * else the printed text, else a Band/Artist/Movie/TV aspect. Title Case,
 * ≤ SUBJECT_MAX chars, never a blank-tee brand. Empty when nothing is printed.
 */
export function titleSubject(input: { subject?: string | null; printedText?: string | null; aspects?: Aspects }): string {
  const a = input.aspects ?? {};
  const fromAspects = first(a, "Band", "Artist", "Music Artist", "Performer/Orchestra", "Movie", "TV Show", "Featured Person/Artist");
  const pick = (s: string | null | undefined) => {
    const segs = printedSegments(s);
    return segs.length ? fitSegments(segs.map(titleCaseWords), SUBJECT_MAX) : "";
  };
  const subj = pick(input.subject) || pick(input.printedText) || pick(fromAspects);
  if (!subj || isBlankBrand(subj)) return "";
  return subj;
}

/** The words that must survive in the title: the first printed block ("Dave Matthews Band"). */
export function subjectKey(subject: string): string {
  return printedSegments(subject)[0] ?? subject;
}

export function titleHasSubject(title: string, subject: string): boolean {
  if (!subject) return true;
  const t = norm(title);
  // the first two words of the print ("dave matthews", "pearl jam", "nirvana") must be there, in order
  const key = norm(subjectKey(subject)).split(" ").slice(0, 2).join(" ");
  return !key || t.includes(key);
}
