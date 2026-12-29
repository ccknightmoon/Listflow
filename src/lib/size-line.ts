// Reading the size line on a tag right (Dec 18, 2026: Sel's Hanes Slayer tee
// was listed as XL; its faded tag says "ADULT 2XL (50-52)(2TG/2XG)").
//
// Blank-tee tags print the size up to three ways on one line: the letter
// size, the chest range in inches, and the French/Spanish codes. When the
// letter is faded the other two still say it. This reads them all and
// returns one size only when the clues agree; it never guesses. Pure, tested.
import { letterSize } from "@/lib/size-mapping";

const ORDER = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];

/** Adult chest ranges printed on tags ("(50-52)") → letter size. */
const CHEST: Array<[number, number, string]> = [
  [30, 32, "XS"], [34, 36, "S"], [38, 40, "M"], [42, 44, "L"], [46, 48, "XL"],
  [50, 52, "2XL"], [54, 56, "3XL"], [58, 60, "4XL"], [62, 64, "5XL"],
];

/** French (TP, P, M, G, TG, 2TG) and Spanish (CH, M, G, EG/XG, 2XG) codes. */
const INTL: Record<string, string> = {
  tp: "XS", p: "S", ch: "S", g: "L", tg: "XL", eg: "XL", xg: "XL",
  ttg: "2XL", "2tg": "2XL", xtg: "2XL", "2xg": "2XL", xxg: "2XL", "2eg": "2XL",
  "3tg": "3XL", "3xg": "3XL", xxxg: "3XL", "3eg": "3XL", "4tg": "4XL", "4xg": "4XL",
};

const KIDS = /\b(youth|kids?|boys?|girls?|toddler|infant|baby|juniors?|\d+\s*t\b|\d+\s*-\s*\d+\s*(?:mo|months|yrs?|years))/i;

export interface SizeClues {
  /** Letter size printed on the line ("2XL"), canonical. */
  letter: string | null;
  /** From the chest range, e.g. "(50-52)" → 2XL. */
  chest: string | null;
  /** From the French/Spanish codes, e.g. "2TG/2XG" → 2XL. */
  intl: string | null;
  kids: boolean;
}

/** Every size clue on a tag size line or tag transcription. */
export function sizeClues(text: string | null | undefined): SizeClues {
  const t = (text ?? "").replace(/[\u2013\u2014]/g, "-");
  const kids = KIDS.test(t);
  let chest: string | null = null;
  if (!kids) {
    for (const m of t.matchAll(/(?:^|[^\d.])(\d{2})\s*-\s*(\d{2})(?![\d.])/g)) {
      const a = Number(m[1]), b = Number(m[2]);
      const hit = CHEST.find(([lo, hi]) => Math.abs(lo - a) <= 1 && Math.abs(hi - b) <= 1);
      if (hit) { chest = hit[2]; break; }
    }
  }
  let intl: string | null = null;
  for (const m of t.matchAll(/(?:^|[\s(/,])([0-9x]{0,3}(?:tg|xg|eg)|tp|ch)(?=$|[\s)/,])/gi)) {
    const v = INTL[m[1].toLowerCase()];
    if (v) { intl = v; break; }
  }
  let letter: string | null = null;
  for (const m of t.matchAll(/(?:^|[\s(/,:])((?:[2-5]\s?x|x{1,4})?\s?(?:l|s)|m|xs|small|medium|large|x-?large|xx-?large)(?=$|[\s)/,])/gi)) {
    const v = letterSize(m[1].replace(/\s+/g, ""));
    if (v) { letter = v; break; }
  }
  return { letter, chest, intl, kids };
}

export interface TagSizeCheck {
  /** The size to use (null = keep what was read). */
  size: string | null;
  /** True when two clues on the tag agree on it. */
  confirmed: boolean;
  /** Clues disagree with each other or with what was read. */
  conflict: boolean;
  /** Plain words for the card when the size was changed. */
  note: string | null;
}

/**
 * What the tag really says. `read` = the size the AI wrote down; `line` =
 * the size line / tag text it copied. The chest range and the French/Spanish
 * codes are printed in plain numbers and survive fading better than the
 * letter, so when they agree with each other they win over a misread letter.
 */
export function checkTagSize(read: string | null | undefined, line: string | null | undefined): TagSizeCheck {
  const c = sizeClues(line);
  const readL = letterSize(read ?? "");
  const lineL = c.letter;
  const strong = [c.chest, c.intl].filter((x): x is string => !!x);
  const strongAgree = strong.length > 0 && strong.every((x) => x === strong[0]) ? strong[0] : null;
  const all = [readL, lineL, ...strong].filter((x): x is string => !!x);
  const distinct = [...new Set(all)];
  if (!all.length) return { size: null, confirmed: false, conflict: false, note: null };
  if (distinct.length === 1) return { size: readL ? null : distinct[0], confirmed: all.length >= 2, conflict: false, note: null };
  // Chest range and codes agree with each other: they win (a faded "2" before
  // "XL" is the usual miss). Just one of them wins only when no letter on the
  // line says otherwise.
  if (strongAgree && (strong.length >= 2 || !lineL || lineL === strongAgree) && ORDER.includes(strongAgree)) {
    const how = [c.chest && "chest range", c.intl && "size codes"].filter(Boolean).join(" and ");
    return { size: strongAgree, confirmed: true, conflict: false, note: readL && readL !== strongAgree ? `Size ${strongAgree} from the tag's ${how} (first read as ${readL}).` : null };
  }
  return { size: null, confirmed: false, conflict: true, note: null };
}

/** Middle chest (laid flat) of each men's/unisex tee size. */
const TEE_MID: Record<string, number> = { XS: 17, S: 19, M: 21, L: 23, XL: 25, "2XL": 27, "3XL": 29, "4XL": 31, "5XL": 33 };

/**
 * The tape says a different size: pit to pit more than 1.75" over the read
 * size's modern middle (a faded "2XL" read as "XL" is the usual miss), or
 * more than 3.25" under it (two sizes: vintage tees run about a size small,
 * so one size under is normal and not worth a second look; Dec 29, 2026).
 * Men's/unisex tops only.
 */
export function tapeDisagrees(size: string | null | undefined, pitToPit: number | null | undefined, fullCut = false): boolean {
  const l = letterSize(size ?? "");
  if (!l || pitToPit == null || !Number.isFinite(pitToPit)) return false;
  const mid = TEE_MID[l];
  if (mid == null) return false;
  const diff = pitToPit - (mid + (fullCut ? 1 : 0));
  return diff > 1.75 || diff < -3.25;
}
