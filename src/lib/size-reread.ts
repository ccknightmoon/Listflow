// Second look at the size tag (Dec 18, 2026, Sel's Slayer tee: faded Hanes
// tag "ADULT 2XL (50-52)(2TG/2XG)" listed as XL).
//
// After the main read, the size is settled from the tag's own clues
// (checkTagSize). When a tag was seen but the size is still unsure (not read,
// clues disagree, or the tape says another size), ONE small extra AI call
// looks only at the size-tag photo at full detail and copies the size line.
// It never guesses: an unreadable tag stays empty and the card says so.
import { checkTagSize, tapeDisagrees } from "@/lib/size-line";
import { kidsTag } from "@/lib/kids-tag";
import { letterSize } from "@/lib/size-mapping";

type Vision = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export const SIZE_REREAD_PROMPT = `This is a close-up of a clothing tag or label. Read ONLY the size.
Zoom in on the small, possibly faded print. Copy the size line character by
character, including any chest range in inches and French/Spanish codes
(e.g. "ADULT 2XL (50-52)(2TG/2XG)"). Look hard for a digit or extra X before
"XL" ("2XL", "XXL", "3XL" are often misread as "XL").
Answer JSON only: {"sizeLine": "<the whole line, or empty>", "size": "<the size as printed, or empty>", "readable": <true only if you can clearly read the size>}`;

/** Switch: AI_SIZE_REREAD=0 turns the second look off. */
export function sizeRereadOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.AI_SIZE_REREAD?.trim() !== "0";
}

function tagOf(v: Vision): Record<string, unknown> {
  return (v.tag && typeof v.tag === "object" ? v.tag : {}) as Record<string, unknown>;
}

function pitToPit(v: Vision): number | null {
  const m = (v.measurements && typeof v.measurements === "object" ? v.measurements : {}) as Record<string, unknown>;
  const raw = m.pitToPit ?? v.pitToPit;
  // The AI sends numbers (21.5), sometimes text ("21.5 in").
  const n = typeof raw === "number" ? raw : parseFloat(str(raw));
  return Number.isFinite(n) ? n : null;
}

const FULL_CUT = /\b(sweatshirts?|hoodies?|jackets?|coats?|crew ?necks?|pullovers?|fleece)\b/i;

/** A tag was in the photos (brand or any tag text read). */
export function tagSeen(v: Vision): boolean {
  const t = tagOf(v);
  return !!(str(t.brand) || str(t.sizeLine) || str(t.size) || str(v.tagText));
}

/** The size the main read settled on, after the tag's own clues. */
export function settleFromClues(v: Vision): Vision {
  const t = tagOf(v);
  const read = str(t.size) || str(v.size);
  const line = [str(t.sizeLine), str(t.size), str(v.tagText)].filter(Boolean).join(" | ");
  const c = checkTagSize(read, line);
  if (!c.size) return c.conflict ? { ...v, sizeConflict: true } : v;
  return withSize(v, c.size, c.note);
}

function withSize(v: Vision, size: string, note: string | null): Vision {
  const out: Vision = { ...v, size, tag: { ...tagOf(v), size }, sizeConflict: false };
  if (note) out.sizeNote = note;
  return out;
}

/** Why a second look is worth it, or null. */
export function rereadReason(v: Vision): string | null {
  if (!tagSeen(v)) return null;
  const size = str(tagOf(v).size) || str(v.size);
  if (!size) return "size not read";
  if (v.sizeConflict === true) return "size clues disagree";
  // A child's size: the adult chest chart doesn't apply.
  if (kidsTag(v)) return null;
  if (tapeDisagrees(size, pitToPit(v), FULL_CUT.test(`${str(v.itemType)} ${str(v.suggestedTitle)}`))) return "tape says another size";
  return null;
}

/** Which photos to look at again: the AI's size-tag photo, else the tag finder's first tags. */
export function rereadPhotos(v: Vision, count: number, finderTags: unknown): number[] {
  const ok = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < count;
  const out: number[] = [];
  if (ok(v.sizeTagPhoto)) out.push(v.sizeTagPhoto);
  if (Array.isArray(finderTags)) for (const x of finderTags) if (ok(x) && !out.includes(x) && out.length < 2) out.push(x);
  return out.slice(0, 2);
}

/**
 * Merge the second look into the main read. Its own clues win; a clear
 * read wins over an empty or clashing first read; an unreadable answer
 * changes nothing.
 */
export function mergeReread(v: Vision, answer: { sizeLine?: unknown; size?: unknown; readable?: unknown } | null): Vision {
  if (!answer) return v;
  const before = str(tagOf(v).size) || str(v.size);
  const c = checkTagSize(str(answer.size), [str(answer.sizeLine), str(answer.size)].filter(Boolean).join(" | "));
  const clear = answer.readable === true || answer.readable === "true";
  const got = c.size ?? (clear && !c.conflict ? letterSize(str(answer.size)) ?? (str(answer.size) || null) : null);
  if (!got) return { ...v, sizeUnreadable: !before };
  const beforeL = letterSize(before);
  if (beforeL && beforeL === letterSize(got)) return { ...v, sizeConflict: false };
  const note = before ? `Size ${got} from a closer look at the tag (first read as ${before}).` : `Size ${got} read from a closer look at the tag.`;
  const line = str(answer.sizeLine);
  const out = withSize(v, got, note);
  if (line) out.tag = { ...(out.tag as Record<string, unknown>), sizeLine: line };
  return out;
}

const NOT_MENS_TOP = /\b(women'?s|womens|ladies|juniors?|girls?|boys?|kids?|youth|toddler|baby|infant|pants|jeans|shorts|skirt|dress)\b/i;

/**
 * A letter size the photo step gave with no size read off a tag is a guess
 * (Dec 27 batch: "M" on a tee with a cut tag and 22.5" pit to pit; Sel
 * listed it as L). For men's/unisex tops with a tape measurement the guess
 * is dropped, so the size comes from the tape by the seller's own sizes and
 * the card says so. Anything else is left alone.
 */
export function dropGuessedSize(v: Vision): Vision {
  if (!v || typeof v !== "object") return v;
  if (str(tagOf(v).size) || !str(v.size) || pitToPit(v) == null) return v;
  if (NOT_MENS_TOP.test(`${str(v.itemType)} ${str(v.suggestedTitle)} ${str(v.department)}`)) return v;
  return { ...v, size: "" };
}
