// Children's sizes (Dec 31, 2026). Two of Sel's tees had tags reading
// "Youth M" and "Youth L" and were set up as men's adult M and L, in Men's
// T-Shirts: a buyer would get a shirt three sizes too small. When the tag
// itself says it's a child's size, the item is a kids' item everywhere:
// Department, eBay category and title. Only a tag decides this, never the
// look, and never a print ("Sonic Youth", "Boys & Girls Club"). Pure, tested.

type Vision = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

export interface KidsTag {
  department: "Boys" | "Girls";
  /** Said on the tag: "Youth" (no boy/girl named), "Boys", "Girls" or "Toddler". */
  word: "Youth" | "Boys" | "Girls" | "Toddler";
}

const SIZE = "(?:x{0,3}-?(?:small|large)|medium|x{0,3}[sl]|m|[2-3]xl|\\d{1,2}(?:\\s*[-/]\\s*\\d{1,2})?)";
const WHO = "(youth|kids?'?|boys?'?s?|girls?'?s?|child(?:ren)?'s|toddlers?'?)";
/** "Youth M", "YOUTH: LARGE", "Boys Size 10-12". */
const BEFORE = new RegExp(`\\b${WHO}(?![\\w'’])[\\s:,()-]*(?:sizes?\\s*)?${SIZE}(?![\\w'’])`, "i");
/** "M Youth", "L (Youth)", "10-12 Boys". */
const AFTER = new RegExp(`(?:^|[\\s(/|,])${SIZE}[\\s:,()-]+${WHO}(?![\\w'’])`, "i");
const ADULT = /\b(adults?|men'?s|women'?s|ladies)\b/i;

function tagWord(line: string, sizeLine: boolean): string | null {
  const t = line.replace(/’/g, "'");
  if (!t || ADULT.test(t)) return null;
  // On the size line the word alone is enough; in the whole tag it has to sit next to a size.
  const m = t.match(BEFORE)?.[1] ?? t.match(AFTER)?.[1] ?? (sizeLine ? t.match(new RegExp(`\\b${WHO}(?![\\w'])`, "i"))?.[1] : undefined);
  if (m) return m.toLowerCase();
  if (sizeLine && /^\s*y(xs|s|m|l|xl)\s*$/i.test(t)) return "youth"; // "YM", "YXL"
  if (sizeLine && /^\s*[2-5]\s?t\s*$/i.test(t)) return "toddler"; // "3T"
  return null;
}

/** What the tag says about a child's size, or null (adult, or it doesn't say). */
export function kidsTag(v: Vision | null | undefined): KidsTag | null {
  if (!v || typeof v !== "object") return null;
  // Already settled (withKidsTag takes the word off the size).
  if (v.kidsTag && typeof v.kidsTag === "object") return v.kidsTag as KidsTag;
  const tag = (v.tag && typeof v.tag === "object" ? v.tag : {}) as Vision;
  const word = tagWord(str(tag.size), true) ?? tagWord(str(tag.sizeLine), true) ?? (ADULT.test(str(tag.sizeLine)) ? null : tagWord(str(v.tagText), false));
  if (!word) return null;
  const girls = word.startsWith("girl") || (!word.startsWith("boy") && /^(girl|wom)/i.test(str(v.department)));
  return {
    department: girls ? "Girls" : "Boys",
    word: word.startsWith("girl") ? "Girls" : word.startsWith("boy") ? "Boys" : word.startsWith("toddler") ? "Toddler" : "Youth",
  };
}

/** "Youth M" → "M", "YL" → "L"; anything else as it is. */
export function plainKidsSize(size: string): string {
  const s = tidy(size.replace(/’/g, "'").replace(new RegExp(`\\b${WHO}(?![\\w'])`, "gi"), " ").replace(/\bsizes?\b/gi, " ").replace(/[():]/g, " "));
  return s.replace(/^y(?=(xs|s|m|l|xl)$)/i, "") || size;
}

/** The photo answer with the tag's word taken seriously: department, specifics and size. */
export function withKidsTag(v: Vision): Vision {
  const k = kidsTag(v);
  if (!k) return v;
  const tag = (v.tag && typeof v.tag === "object" ? v.tag : {}) as Vision;
  const specifics = { ...((v.specifics && typeof v.specifics === "object" ? v.specifics : {}) as Vision) };
  for (const key of Object.keys(specifics)) if (/^department$/i.test(key)) delete specifics[key];
  specifics.Department = k.department;
  return {
    ...v, kidsTag: k, department: k.department, specifics,
    size: plainKidsSize(str(v.size)),
    tag: { ...tag, ...(str(tag.size) ? { size: plainKidsSize(str(tag.size)) } : {}) },
  };
}

/** Is this Department a child's? */
export const isKidsDepartment = (d: string | null | undefined) => /^(boys?|girls?|kids?|youth|toddler|baby|unisex kids|unisex baby)\b/i.test((d ?? "").trim());

/** An eBay category path for children ("... > Kids > Boys > ...", "Baby & Toddler Clothing"). */
export const isKidsPath = (path: string) => /(^|>)[^>]*\b(kids?|boys?'?|girls?'?|baby|toddlers?|children'?s?|infants?)\b/i.test(path);

const ADULT_PATH = /(^|[>:])[^>:]*\b(men|women)(['’]?s)?\b/i;

/**
 * An item read before the check above existed (or moved by hand): its tag
 * says a child's size but it sits in an adult category. Worked out from what
 * was saved with the item, so a batch opened later is caught too (Jan 1,
 * 2027, Sel: "Why won't it be flagged though?"). "Youth M", or null.
 * `kidsOk` = the seller said it's sold as an adult size on purpose.
 */
export function kidsMismatch(r: { kidsOk?: boolean; categoryPath?: string | null; size?: string; tag?: unknown; tagText?: string } | null | undefined): string | null {
  if (!r || r.kidsOk) return null;
  const path = r.categoryPath ?? "";
  if (!ADULT_PATH.test(path) || isKidsPath(path)) return null;
  const k = kidsTag(r as Vision);
  if (!k) return null;
  return tidy(`${k.word} ${plainKidsSize(str(r.size))}`);
}

/** The reason on the card; quick-questions.ts turns it into buttons. */
export const kidsReason = (size: string) => `The tag says ${size}, but it's set up as an adult size`;

const TITLE_MAX = 80;
const GARMENT = "(?:graphic|long sleeve|t-?shirt|tee|shirt|polo|button-up|hoodie|sweatshirt|jersey|jacket|pants|jeans|shorts)";
const SIZE_IN_TITLE = new RegExp(`(^|\\s)((?:size\\s+)?${SIZE})(?=\\s|$)`, "gi");

/** The child's size said in the title, next to the size: "... T-Shirt Youth Large". */
export function kidsTitle(title: string, k: KidsTag): string {
  let t = tidy(title.replace(/\b(men's|mens|women's|womens|adult|unisex)\b/gi, " "));
  if (new RegExp(`\\b${k.word}\\s+(size\\s+)?(${SIZE}|${GARMENT})(\\s|$)`, "i").test(t)) return t;
  // The last size in the title is the item's ("Big L 90s Tee Large").
  // A bare number is one only when nothing else is ("... Size L Black Earnhardt 3").
  const sizes = [...t.matchAll(SIZE_IN_TITLE)];
  const at = sizes.filter((m) => /^size\s/i.test(m[2])).pop() ?? sizes.filter((m) => !/^\d/.test(m[2]) || /xl$/i.test(m[2])).pop() ?? sizes.pop();
  if (at?.index === undefined) t = `${t} ${k.word}`;
  else t = `${t.slice(0, at.index)}${at[1] || ""}${k.word} ${at[2].replace(/^size\s+/i, "")}${t.slice(at.index + at[0].length)}`;
  t = tidy(t);
  // Too long: the last words go (color, extras), never the size.
  const keep = new RegExp(`${k.word}\\s+${SIZE}$`, "i");
  while (t.length > TITLE_MAX) {
    const cut = t.slice(0, t.lastIndexOf(" "));
    if (!cut || keep.test(t)) {
      // The size is last: take a word from just before it.
      const m = t.match(new RegExp(`^(.*)\\s\\S+(\\s${k.word}\\s+${SIZE})$`, "i"));
      if (!m) return title.slice(0, TITLE_MAX);
      t = `${m[1]}${m[2]}`;
    } else t = cut;
  }
  return t;
}
