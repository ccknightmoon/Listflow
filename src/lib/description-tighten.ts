// Keeps the eBay description short and non-repeating (Dec 2026, Sel: "make
// sure that nothing repeats itself and don't say extra ... so the customer
// isn't spending much time reading it like an essay").
//
//  * summary  → ONE short factual sentence: no sales talk ("great casual
//               piece for fans"), no "vintage" without evidence, and years
//               must match the print/title (a "2002" on a "2005" shirt is
//               dropped rather than guessed).
//  * dedupe   → a sentence is dropped when an earlier part (Store intro,
//               generated body) already says the same thing: see photos,
//               measured flat/approximate, pre-owned, sold as-is, ships fast.
//               A sentence that adds anything new (e.g. "within 1 business
//               day", "No returns") stays.

const FLUFF = /\b(great|perfect|ideal|must[- ]have|fans? of|anyone who|anyone looking|add (this|it) to|stand out|wardrobe|statement piece|eye[- ]catching|don'?t miss|grab (it|yours)|unique piece|timeless|stylish|cool|awesome|amazing|gorgeous|beautiful|show (off|your)|perfect for)\b/i;
const VINTAGE = /\b(vintage|retro|antique|old[- ]school)\b\s*/gi;

/** Sentences of a text (keeps "Sz. M" / "approx." from splitting badly). */
export function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const years = (s: string) => [...s.matchAll(/\b(19[5-9]\d|20[0-3]\d)\b/g)].map((m) => m[1]);

export interface SummaryContext {
  /** Title + printed text + specifics: the facts years/names must agree with. */
  reference: string;
  /** Vintage is backed by a tag/date/era (Vintage aspect, Decade, date code). */
  vintageEvidence: boolean;
}

/** One short factual sentence, or "" when there's nothing trustworthy left. */
export function tightenSummary(raw: string | null | undefined, ctx: SummaryContext): string {
  const refYears = new Set(years(ctx.reference));
  for (let s of sentences(raw ?? "")) {
    if (/^measurements?:/i.test(s)) continue;
    if (FLUFF.test(s)) continue;
    // A year that isn't on the item/title is a guess: drop the sentence.
    if (years(s).some((y) => !refYears.has(y))) continue;
    if (!ctx.vintageEvidence) s = s.replace(VINTAGE, "").replace(/\ba (?=[aeiou])/gi, "an ").replace(/\ban (?=[^aeiou\s])/gi, "a ");
    s = s.replace(/^(this|it) is (a|an)\s+/i, "").replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").trim();
    if (s.length < 12) continue;
    s = s.charAt(0).toUpperCase() + s.slice(1);
    return /[.!?]$/.test(s) ? s : `${s}.`;
  }
  return "";
}

// ------------------------------------------------------------------ dedupe --

/** Topics a sentence covers (coarse; used only to spot repeats). */
export function topics(s: string): Set<string> {
  const t = s.toLowerCase();
  const out = new Set<string>();
  if (/\b(photos?|pictures?|pics?|images?)\b/.test(t) && /\b(see|view|review|check|look|shown|seen|as seen|details?)\b/.test(t)) out.add("photos");
  if (/\bmeasure/.test(t) && /\b(fit|review|see|check)\b/.test(t)) out.add("measure-check");
  if (/\bmeasure/.test(t) && /\b(flat|approx|approximate|approximately)\b/.test(t)) out.add("measure-flat");
  if (/\b(pre-?owned|used|second[- ]hand|thrifted)\b/.test(t)) out.add("preowned");
  if (/\bas[- ]is\b/.test(t)) out.add("as-is");
  if (/\b(ship|shipped|ships|shipping|dispatch)\b/.test(t)) out.add("ships");
  if (/\b(pack|packed|packaged)\b/.test(t)) out.add("packed");
  if (/\bunique\b/.test(t)) out.add("unique");
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Drop sentences of `text` that only repeat what `earlier` already says.
 * Kept: anything with new topics or concrete details (numbers, "no returns").
 */
export function dropRepeats(text: string, earlier: string[]): string {
  const seenNorm = new Set(earlier.flatMap(sentences).map(norm));
  const covered = new Set(earlier.flatMap((e) => sentences(e).flatMap((s) => [...topics(s)])));
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const out: string[] = [];
    for (const s of sentences(line)) {
      const n = norm(s);
      if (seenNorm.has(n)) continue;
      const tp = topics(s);
      const concrete = /\d|\bno\b|\bnot\b|\bfree\b|\bcombine|\bmessage|\breturn/i.test(s);
      if (tp.size && [...tp].every((x) => covered.has(x)) && !concrete) continue;
      out.push(s);
      seenNorm.add(n);
      for (const x of tp) covered.add(x);
    }
    if (out.length) kept.push(out.join(" "));
  }
  return kept.join("\n").trim();
}

/** What the intro + notes already promise, so the generated body doesn't repeat it. */
export function coveredTopics(...texts: Array<string | null | undefined>): Set<string> {
  return new Set(texts.flatMap((t) => sentences(t ?? "").flatMap((s) => [...topics(s)])));
}
