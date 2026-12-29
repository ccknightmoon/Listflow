// The item's era, confirmed by the seller with one tap (Dec 29, 2026). Pure.
// Sel's Dec 27 batch: every title edit was a missing "Vintage"/"90s" or a
// wrong size, and eBay's own Vintage / Year Manufactured fields stayed empty
// because only the title was typed. The title is the one place the era lives:
// everything else (the chip, eBay's fields) follows it.
// The AI never writes an era by itself without evidence; its hunch is only a
// button (eraHintOf).
import type { AspectDef, Aspects } from "@/lib/item-specifics";
import { TITLE_MAX } from "@/lib/listing-consistency";
import { splitEra } from "@/lib/seo-title";

export const ERAS = ["Vintage", "60s", "70s", "80s", "90s", "Y2K"] as const;
export type Era = (typeof ERAS)[number];
export const isEra = (v: unknown): v is Era => (ERAS as readonly unknown[]).includes(v);

/** What the title says: "Vintage 90s". Y2K isn't called vintage. */
export function eraWords(era: Era): string {
  return era === "Vintage" || era === "Y2K" ? era : `Vintage ${era}`;
}

/** "Vintage 90s ..." -> "90s"; "Vtg Nike" -> "Vintage"; "" = the title claims no era. */
export function eraOfTitle(title: string | null | undefined, brand?: string | null): Era | "" {
  const { era } = splitEra(title ?? "", brand);
  let out: Era | "" = "";
  for (const w of era) {
    if (/^(vintage|vtg)$/i.test(w)) { out ||= "Vintage"; continue; }
    if (/^y2k$/i.test(w) || /^'?(20)?00'?s$/i.test(w)) return "Y2K";
    const d = w.match(/([2-9])0'?s$/i);
    if (d && isEra(`${d[1]}0s`)) return `${d[1]}0s` as Era;
    out ||= "Vintage";
  }
  return out;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const SIZE_WORD = /^(x{0,4}[sl]|[2-6]xl|m|small|medium|large|\d{2}x\d{2}|\d{1,3}(\.5)?)$/i;

/** 80 characters with the era in front: "Size" goes first, then words from the end, never the size itself. */
function fitKeepingSize(title: string, size: string | null | undefined): string {
  let t = title;
  if (t.length > TITLE_MAX) t = tidy(t.replace(/\bSize (?=\S)/i, ""));
  const mine = new Set((size ?? "").toLowerCase().split(/\s+/).filter(Boolean));
  while (t.length > TITLE_MAX) {
    const words = t.split(" ");
    let k = words.length - 1;
    while (k > 2 && (SIZE_WORD.test(words[k]) || mine.has(words[k].toLowerCase()))) k--;
    if (k <= 2) return t.slice(0, TITLE_MAX).trim();
    words.splice(k, 1);
    t = words.join(" ");
  }
  return t;
}

/** The title with exactly this era in front ("" = no era words). */
export function titleWithEra(title: string, era: Era | "", src: { brand?: string | null; size?: string | null } = {}): string {
  const { rest } = splitEra(title, src.brand);
  if (!rest.length) return title;
  return fitKeepingSize(tidy([era ? eraWords(era) : "", ...rest].join(" ")), src.size);
}

/** eBay's own fields for an era. Y2K gets the years only: not all of it is 20 years old. */
export function eraAspects(era: Era | "", defs?: Pick<AspectDef, "name">[] | null): Aspects {
  if (!era) return {};
  const d = era.match(/^(\d)0s$/)?.[1];
  const start = era === "Y2K" ? 2000 : d ? 1900 + Number(d) * 10 : null;
  const all: Aspects = {
    ...(era === "Y2K" ? {} : { Vintage: ["Yes"] }),
    ...(start ? { Decade: [`${start}s`], "Year Manufactured": [`${start}-${start + 9}`] } : {}),
  };
  if (!defs?.length) return all;
  const known = new Set(defs.map((x) => x.name));
  return Object.fromEntries(Object.entries(all).filter(([k]) => known.has(k)));
}

export const ERA_ASPECTS = ["Vintage", "Decade", "Year Manufactured"] as const;

/** The AI's hunch about age with the clue it saw. Only ever offered as a button. */
export interface EraHint { era: Era; why: string }

export function eraHintOf(src: { eraGuess?: unknown; eraGuessWhy?: unknown } | null | undefined): EraHint | null {
  const raw = typeof src?.eraGuess === "string" ? src.eraGuess.trim() : "";
  const why = typeof src?.eraGuessWhy === "string" ? tidy(src.eraGuessWhy).slice(0, 80) : "";
  // No clue = no hint: "looks old" isn't something the seller can check.
  if (!raw || !why) return null;
  const era = eraOfTitle(raw);
  return era ? { era, why } : null;
}
