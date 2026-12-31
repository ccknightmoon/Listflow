// Free "check before listing" (Dec 13, 2026, Sel picked "Build all five").
// Pure, no AI. Fixes the safe mismatches found in Sel's own listings and
// says what it changed:
//  - long-sleeve shirts titled just "T-Shirt"/"Tee"
//  - graphic tees marked Pattern "Solid"
//  - "Organic" as a material (not a fabric)
//  - a misread brand in the title ("Gilda" for Gildan)
//  - filler words ("Comfortable", "Everyday Wear")
//  - a description that still names the old size after the size changed
import type { Aspects } from "@/lib/item-specifics";

export const TITLE_MAX = 80;

export interface ConsistencyInput {
  title: string;
  aspects: Aspects;
  brand?: string | null;
}

export interface ConsistencyResult {
  title: string;
  aspects: Aspects;
  /** Plain words for each change made. */
  fixes: string[];
}

const firstOf = (a: Aspects, ...keys: string[]) => {
  for (const k of keys) {
    const v = a[k]?.[0];
    if (v && v.trim()) return v.trim();
  }
  return null;
};

const tidy = (t: string) => t.replace(/\s+/g, " ").replace(/\s+([,.])/g, "$1").trim();

/** Words that add nothing to search (never brand, size, colour or type). */
const FILLER_PHRASES = [/\bcasual everyday wear\b/gi, /\beveryday wear\b/gi, /\beveryday\b/gi, /\bcomfortable\b/gi, /\bcomfy\b/gi, /\bstylish\b/gi, /\btrendy\b/gi, /\bfashionable\b/gi, /\bcute\b/gi, /\bnice\b/gi, /\bgreat\b/gi, /\bperfect\b/gi, /\bawesome\b/gi, /\bbeautiful\b/gi, /\bgorgeous\b/gi];

export function dropFillerWords(title: string): { title: string; dropped: string[] } {
  let t = title;
  const dropped: string[] = [];
  for (const re of FILLER_PHRASES) {
    t = t.replace(re, (m) => {
      dropped.push(m);
      return " ";
    });
  }
  return { title: tidy(t), dropped };
}

/** "Gilda" -> "Gildan" when the title has a clipped/misread brand word. */
export function fixBrandInTitle(title: string, brand: string | null | undefined): { title: string; from?: string } {
  const b = (brand ?? "").trim();
  if (!b || /^unbranded$/i.test(b) || b.includes(" ") || b.length < 5) return { title };
  if (new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(title)) return { title };
  const words = title.split(" ");
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[^A-Za-z'-]/g, "");
    if (w.length >= 4 && w.length < b.length && b.length - w.length <= 2 && b.toLowerCase().startsWith(w.toLowerCase())) {
      const from = words[i];
      words[i] = words[i].replace(w, b);
      return { title: words.join(" "), from };
    }
  }
  return { title };
}

/** "T-Shirt" -> "Long Sleeve T-Shirt" when the specifics say long sleeve. */
export function addLongSleeve(title: string, aspects: Aspects): string | null {
  const sleeve = firstOf(aspects, "Sleeve Length");
  if (!sleeve || !/^long/i.test(sleeve)) return null;
  if (/\blong[- ]?sleeve|\bLS\b|\bl\/s\b/i.test(title)) return null;
  const re = /\b(Graphic Tee|T-?Shirt|Tee)\b/i;
  if (!re.test(title)) return null;
  let next = title.replace(re, (m) => `Long Sleeve ${m}`);
  // Make room: "Size 2XL" -> "2XL", then drop "Men's" (Department is in the specifics).
  if (next.length > TITLE_MAX) next = next.replace(/\bSize (?=(X{0,3}S|M|X{0,3}L|[2-6]XL|XXL|XXXL)\b)/i, "");
  if (next.length > TITLE_MAX) next = tidy(next.replace(/\bMen's\b/, ""));
  return next.length <= TITLE_MAX ? next : null;
}

const STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const ACRONYMS = "LSU|TCU|BYU|UCLA|USC|UNC|FSU|UNLV|SMU|VCU|NFL|NBA|MLB|NHL|MLS|NCAA|WNBA|NFC|AFC|USA|WWE|WWF|UFC|NASA|NASCAR|YMCA|XL|XXL|XLT";
const AFTER_AMP = "(?:vintage|graphic|long sleeve|short sleeve|t-?shirts?|tee|shirt|hoodie|sweatshirt|men's|women's|youth|size|small|medium|large)";
/** State codes that are also words ("Or", "Me", "Hi") only change when said twice. */
const WORDY_STATES = /^(IN|OR|ME|HI|OK|OH|MA|PA|LA|ID|DE|AL)$/i;

/**
 * Small slips when a title is put together from what's printed (Dec 31, 2026,
 * seen in Sel's batch): "Peshtigo, Wi Wi" → "Peshtigo, WI", "Diving Club &
 * Long Sleeve" → "Diving Club Long Sleeve", "Lsu" → "LSU". Never adds a word.
 */
export function tidyTitleSlips(title: string): string {
  let t = title;
  t = t.replace(new RegExp(`,\\s*(${STATES})(,?\\s+\\1)?(?=\\s|$)`, "gi"), (m, st: string, twice?: string) => (twice || !WORDY_STATES.test(st) ? `, ${st.toUpperCase()}` : m));
  // An "&" with nothing to join: the next word starts the item type or size.
  t = t.replace(new RegExp(`(\\S+)\\s+[&+]\\s+(?=${AFTER_AMP}(?:\\s|$))`, "gi"), (m, before: string) => (new RegExp(`^${AFTER_AMP}$`, "i").test(before) ? m : `${before} `));
  t = t.replace(/\s+[&+,-]\s*$/, "");
  t = t.replace(new RegExp(`(^|\\s)(${ACRONYMS})(?=\\s|$)`, "gi"), (_m, sp: string, w: string) => `${sp}${w.toUpperCase()}`);
  return tidy(t);
}

const NOT_A_MATERIAL = /^(organic|natural|soft|vintage|blend|mixed|unknown|n\/?a|other material)$/i;

export function harmonizeListing(input: ConsistencyInput): ConsistencyResult {
  const fixes: string[] = [];
  const aspects: Aspects = { ...input.aspects };
  let title = input.title ?? "";

  const brand = input.brand ?? firstOf(aspects, "Brand");
  const b = fixBrandInTitle(title, brand);
  if (b.from) {
    title = b.title;
    fixes.push(`Title: "${b.from}" → "${brand}" (the brand).`);
  }

  const f = dropFillerWords(title);
  if (f.dropped.length && f.title.split(" ").length >= 3) {
    title = f.title;
    fixes.push(`Title: dropped filler words (${[...new Set(f.dropped.map((d) => d.trim()))].join(", ")}).`);
  }

  const ls = addLongSleeve(title, aspects);
  if (ls) {
    title = ls;
    fixes.push(`Title: added "Long Sleeve" (it's a long-sleeve shirt).`);
  }

  const slips = tidyTitleSlips(title);
  if (slips !== tidy(title)) {
    title = slips;
    fixes.push("Title: small slips tidied (a doubled or dangling word, capitals).");
  }

  // Graphic tees aren't "Solid".
  const pattern = firstOf(aspects, "Pattern");
  const graphic = /graphic/i.test(firstOf(aspects, "Style") ?? "") || /\bgraphic\b/i.test(title);
  if (pattern && /^solid$/i.test(pattern) && graphic) {
    aspects["Pattern"] = ["Graphic Print"];
    fixes.push(`Pattern: "Solid" → "Graphic Print" (it has a graphic).`);
  }

  for (const k of ["Material", "Outer Shell Material", "Fabric Type"]) {
    const vals = aspects[k];
    if (!vals?.length) continue;
    const kept = vals.filter((v) => !NOT_A_MATERIAL.test(v.trim()));
    if (kept.length === vals.length) continue;
    if (kept.length) aspects[k] = kept;
    else delete aspects[k];
    fixes.push(`${k}: removed "${vals.filter((v) => !kept.includes(v)).join(", ")}" (not a fabric).`);
  }

  return { title: tidy(title), aspects, fixes };
}

// ------------------------------------------------------------ description --

const SIZE_TOKENS = ["XXS", "XS", "XXXXL", "XXXL", "XXL", "XL", "2XL", "3XL", "4XL", "5XL", "6XL", "Small", "Medium", "Large", "X-Large", "XX-Large"];
const SIZE_RE = new RegExp(`(?<![\\w-])(?:Size\\s+)?(${SIZE_TOKENS.map((s) => s.replace("-", "\\-")).join("|")})(?![\\w-])`, "g");
const canon = (s: string) => {
  const u = s.toUpperCase().replace(/^SIZE\s+/, "").replace(/-/g, "");
  const map: Record<string, string> = { SMALL: "S", MEDIUM: "M", LARGE: "L", XLARGE: "XL", XXLARGE: "2XL", XXL: "2XL", XXXL: "3XL", XXXXL: "4XL" };
  return map[u] ?? u;
};

/**
 * The item's summary still names the old size after the size was changed
 * ("Gildan XL Grey T-Shirt" when the size is now 2XL). Only when the text
 * names exactly one size and it's a different one; letter sizes only.
 */
export function syncSizeInText(text: string | null | undefined, size: string | null | undefined): string | null {
  if (!text || !size) return null;
  const target = canon(size.trim());
  if (!/^(XXS|XS|S|M|L|XL|[2-6]XL)$/.test(target)) return null;
  const found = [...text.matchAll(SIZE_RE)].map((m) => m[1]);
  const distinct = [...new Set(found.map(canon))];
  if (distinct.length !== 1 || distinct[0] === target) return null;
  const words: Record<string, string> = { S: "Small", M: "Medium", L: "Large" };
  return text.replace(SIZE_RE, (m, tok: string) => {
    const spelled = /^[a-z]/i.test(tok) && tok.length > 3; // Small/Medium/Large/X-Large
    const repl = spelled && words[target] ? words[target] : target;
    return m.replace(tok, repl);
  });
}
