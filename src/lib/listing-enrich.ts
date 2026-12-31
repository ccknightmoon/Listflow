// Turns the vision answer into a pro-level eBay listing (Nov 2026):
//  1. pick the eBay category (same function publishing uses),
//  2. load that category's required + recommended aspects,
//  3. fill aspects from what the photos showed (draft fields, tag text,
//     measurements, the vision "specifics"),
//  4. ask a cheap text-only model to map the remaining facts onto the
//     category's exact aspect names/values — facts only, blanks allowed,
//  5. fit the title and flag required aspects that are still empty.
// Runs inside an eBay request context (taxonomy calls use the seller's token).
import { harmonizeListing } from "@/lib/listing-consistency";
import { noTagFill } from "@/lib/no-tag";
import { kidsTag, kidsTitle, withKidsTag } from "@/lib/kids-tag";
import { openAIPost } from "@/lib/openai-request";
import { historyHintText, type HistoryLookup } from "@/lib/seller-history";
import { textModel } from "@/lib/ai-models";
import { buildAspectSchema, parseSchemaAnswer } from "@/lib/aspect-schema";
import { ensureSubjectInTitle, eraFirst, seoTitle, titleIssues } from "@/lib/seo-title";
import { isBlankBrand, isSizeLikeBrand, titleSubject } from "@/lib/title-subject";
import { tightenSummary } from "@/lib/description-tighten";
import { readTapeMeasurements, measurementFlagIssues, type MeasurementFlag, type TapeResult } from "@/lib/tape-measurements";
import { assessConfidence, type Confidence } from "@/lib/confidence";
import { chooseCategory } from "@/lib/ebay-category";
import { tagSeen, dropGuessedSize } from "@/lib/size-reread";
import type { TeeChart } from "@/lib/size-chart";
import { classifyGarment, consistencyIssues, dedupeAspects, defsForKind, measurementKeysFor, PHOTO_ONLY_ASPECTS, sanitizeForItem, type GarmentKind } from "@/lib/garment";
import { fetchAspectDefs, defsForClient } from "@/lib/ebay-aspects";
import {
  aspectsFromDraft, aspectsToAsk, composeTitle, fitTitle, measurementAspects, measurementLines, measurementsFrom,
  mergeAspects, missingRequiredAspects, parseAiAspects, type AspectDef, type Aspects, type Measurement,
} from "@/lib/item-specifics";

export interface EnrichedListing {
  /** What the free check before listing changed (listing-consistency.ts). */
  checkFixes?: string[];
  /** Ready vs Needs a look, with the exact fields (src/lib/confidence.ts). */
  confidence: Confidence;
  /** Which facts were read from tags/labels (evidence) vs. inferred from the look. */
  evidence: TagEvidence;
  categoryId: string | null;
  categoryPath: string | null;
  categoryNeedsReview: boolean;
  garmentKind: GarmentKind;
  /** Contradictions found by the self-check (shown on the review screen). */
  issues: string[];
  itemSpecifics: Aspects;
  missingRequired: string[];
  aspectDefs: AspectDef[];
  measurementsList: Measurement[];
  /** Tape-measure reading: 0–1 per filled value; flagged ones were left blank. */
  measurementConfidence?: TapeResult["confidence"];
  measurementFlags?: MeasurementFlag[];
  tapeDetected?: boolean;
  suggestedTitle: string;
}

/** The old top-level fields (pitToPit/length/waist/inseam) follow the trusted values only. */
function withTrustedTopLevel(v: Vision, ms: Measurement[]): Vision {
  const fmt = (k: Measurement["key"]) => {
    const m = ms.find((x) => x.key === k);
    return m ? `${m.inches}${m.approx ? " approx" : ""}` : "";
  };
  return { ...v, pitToPit: fmt("pitToPit"), length: fmt("length"), waist: fmt("waist"), inseam: fmt("inseam") };
}

type Vision = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Old prompt returned measurements at the top level; new one nests them. Accept both. */
export function visionMeasurements(v: Vision): Measurement[] {
  const nested = (v.measurements && typeof v.measurements === "object" ? v.measurements : {}) as Record<string, unknown>;
  return measurementsFrom({
    pitToPit: nested.pitToPit ?? v.pitToPit, length: nested.length ?? v.length, sleeve: nested.sleeve, shoulder: nested.shoulder,
    waist: nested.waist ?? v.waist, inseam: nested.inseam ?? v.inseam, rise: nested.rise, legOpening: nested.legOpening,
  });
}

export interface TagEvidence {
  brandFromTag: boolean;
  sizeFromTag: boolean;
  materialFromTag: boolean;
  countryFromTag: boolean;
  singleStitch: boolean;
  dateCode: string | null;
  /** What the print says (band/tour/year, movie, team...), for the title. */
  subject?: string | null;
}

const tagOf = (v: Vision) => ((v.tag && typeof v.tag === "object" ? v.tag : {}) as Record<string, unknown>);

/** "100% Polyester" → "Polyester"; "50% Cotton 50% Polyester" → "Cotton/Polyester" (largest first). */
export function fiberToMaterial(fiber: string): string {
  const parts = [...fiber.matchAll(/(\d{1,3})\s*%\s*([A-Za-z][A-Za-z ]*?)(?=\s*\d|\s*[,/;]|$)/g)]
    .map((m) => ({ pct: Number(m[1]), name: m[2].trim().replace(/\b\w/g, (c) => c.toUpperCase()) }))
    .filter((p) => p.name && p.pct > 0)
    .sort((a, b) => b.pct - a.pct);
  if (!parts.length) return fiber.trim();
  return parts.slice(0, 2).map((p) => p.name).join("/");
}

/** A brand read by the AI, minus size labels mistaken for one ("XXX", "XL"). */
function brandStr(x: unknown): string {
  const b = str(x);
  return isSizeLikeBrand(b) ? "" : b;
}

/** Pass A tag facts (OCR) — these win over anything inferred from the look. */
export function tagEvidence(v: Vision): TagEvidence & { brand: string; size: string; material: string; country: string } {
  const t = tagOf(v);
  const brand = brandStr(t.brand), size = str(t.size), fiber = str(t.fiber), country = str(t.madeIn);
  return {
    brand, size, material: fiber ? fiberToMaterial(fiber) : "", country,
    brandFromTag: !!brand, sizeFromTag: !!size, materialFromTag: !!fiber, countryFromTag: !!country,
    singleStitch: v.singleStitch === true || v.singleStitch === "true",
    dateCode: str(t.dateCode) || null,
    subject: titleSubject({ subject: str(v.subject), printedText: str(v.printedText) }) || null,
  };
}

export function visionFacts(v: Vision) {
  const t = tagEvidence(v);
  return {
    title: str(v.suggestedTitle), brand: t.brand || brandStr(v.brand), color: str(v.color), size: t.size || str(v.size), department: str(v.department),
    item_type: str(v.itemType), style: str(v.style), material: t.material || str(v.material), theme: str(v.theme), sleeve_length: str(v.sleeveLength),
    neckline: str(v.neckline), fit: str(v.fit), pattern: str(v.pattern), vintage: str(v.vintage), character: str(v.character),
    character_family: str(v.characterFamily), year_manufactured: str(v.yearManufactured), season: str(v.season),
  };
}

function visionSpecifics(v: Vision): Aspects {
  const s = { ...((v.specifics && typeof v.specifics === "object" ? v.specifics : {}) as Record<string, unknown>) };
  // A "Made in" tag is the evidence for country of manufacture.
  const madeIn = str(tagOf(v).madeIn);
  if (madeIn) s["Country/Region of Manufacture"] = madeIn;
  const out: Aspects = {};
  for (const [k, val] of Object.entries(s)) {
    const t = k.toLowerCase() === "brand" ? brandStr(val) : str(val);
    if (t) out[k] = k === "Features" || k === "Accents" ? t.split(/\s*,\s*/).filter(Boolean) : [t];
  }
  return out;
}

/**
 * Brand right after the era: "Jacket Carhartt Vintage 90s" → "Vintage 90s
 * Carhartt Jacket" (era first since Dec 15, 2026; see eraFirst).
 */
export function brandFirst(title: string, brand: string | null | undefined): string {
  const b = (brand ?? "").trim();
  // Blank-tee makers (Gildan, Fruit of the Loom...) never lead: the print is what buyers search.
  if (!b || /^unbranded$/i.test(b) || isBlankBrand(b) || !title) return eraFirst(title, b || null);
  const i = title.toLowerCase().indexOf(b.toLowerCase());
  if (i <= 0) return eraFirst(title, b);
  return eraFirst(fitTitle(`${title.slice(i, i + b.length)} ${title.slice(0, i)}${title.slice(i + b.length)}`), b);
}

/** Title: the AI's own if it's sensible, else composed from the facts in eBay order. */
export function chooseTitle(v: Vision, aspects: Aspects): string {
  const brand = aspects["Brand"]?.[0] ?? brandStr(v.brand);
  const subject = titleSubject({ subject: str(v.subject), printedText: str(v.printedText), aspects });
  const own = ensureSubjectInTitle(brandFirst(fitTitle(str(v.suggestedTitle)), brand), subject, brand);
  if (own.length >= 25) return own;
  const first = (k: string) => aspects[k]?.[0] ?? null;
  return composeTitle({
    brand: first("Brand"),
    vintage: first("Vintage") === "Yes",
    era: str(v.era) || null,
    department: first("Department"),
    itemType: first("Type") ?? str(v.itemType),
    details: [first("Product Line"), first("Model"), first("Team"), first("Player"), first("Character"), first("Style"), first("Material"), ...(aspects["Features"] ?? []).slice(0, 2)].filter(Boolean) as string[],
    size: first("Size"),
    color: first("Color"),
  }) || own;
}

/** The AI's own title (no eBay connection): same subject check. */
export function visionOnlyTitle(v: Vision): string {
  const brand = brandStr(tagOf(v).brand) || brandStr(v.brand);
  const subject = titleSubject({ subject: str(v.subject), printedText: str(v.printedText) });
  return ensureSubjectInTitle(brandFirst(fitTitle(str(v.suggestedTitle)), brand), subject, brand) || str(v.suggestedTitle);
}

const FILL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["aspects"],
  properties: {
    aspects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "values"],
        properties: { name: { type: "string" }, values: { type: "array", items: { type: "string" } } },
      },
    },
  },
};

export function fillPrompt(facts: Record<string, unknown>, ask: ReturnType<typeof aspectsToAsk>, itemDescription = ""): string {
  return `You fill eBay item specifics for a secondhand listing.
THE ITEM IS: ${itemDescription || "see facts"}.
Use ONLY the facts below (read from the item's photos and tags). If a fact
for an aspect isn't directly supported, leave that aspect out. Never guess.
When an aspect lists allowed values, use one of them exactly — but if none
of the allowed values truly describes THIS item, leave the aspect out
(never pick the "closest" value: e.g. no "Joggers" for a jersey).
Players, teams and leagues go in Player/Team/League/Sport, never in
Character or Character Family (those are for cartoon/movie characters).
Material means fiber from the tag (e.g. Polyester, Cotton) — "jersey" or
"knit" is a fabric construction, not a material.

FACTS:
${JSON.stringify(facts, null, 1)}

ASPECTS TO FILL (name, required?, multi-value?, allowed values):
${JSON.stringify(ask)}

Answer as JSON: {"aspects":[{"name":"<exact aspect name>","values":["…"]}]}`;
}

export function passBPrompt(facts: Record<string, unknown>, itemDescription: string): string {
  return `You fill eBay item specifics for a secondhand listing.
THE ITEM IS: ${itemDescription}.
Use ONLY the facts below, which were read from the item's photos and tags.
Return null for any aspect the facts don't directly support. Never guess.
Where an aspect has a fixed list, pick the value that truly describes this
item, or null — never a "closest" value that contradicts it.
Brand is the maker (from the tag), never a league or team. Players, teams and
leagues go in Player/Team/League/Sport, never Character. Material is the
fiber from the tag ("jersey"/"knit" are constructions). Multi-value aspects
list each value separately (e.g. Season: ["Fall","Winter"]).

FACTS:
${JSON.stringify(facts, null, 1)}`;
}

/**
 * Year from a US government contract number on a spec label: the two digits
 * after the DSA/DLA/DPSC/SPO prefix (DSA 100-74-C-1234 = 1974,
 * DLA100-86-C-0408 = 1986). null when there's none.
 */
export function contractYear(v: Vision, now = new Date()): number | null {
  const text = [str(tagOf(v).contract), str(tagOf(v).dateCode), str(v.tagText)].join(" ");
  const m = text.match(/\b(?:DSA|DLA|DPSC|SPO)\s*-?\s*\d{3,4}\s*-\s*(\d{2})\b/i);
  if (!m) return null;
  const yy = Number(m[1]);
  const year = yy + (yy + 2000 > now.getFullYear() ? 1900 : 2000);
  return year >= 1950 && year <= now.getFullYear() ? year : null;
}

/** 1974 → "70s"; 2003 → "Y2K"; 2015 → null (not vintage-era wording). */
export function eraFromYear(year: number | null): string | null {
  if (!year) return null;
  if (year >= 1950 && year < 2000) return `${String(year).slice(2, 3)}0s`;
  if (year >= 2000 && year < 2005) return "Y2K";
  return null;
}

/** Vintage/decade only with evidence: the vision step said vintage AND gave an era/date, or a contract year is 20+ years old. */
export function vintageEvidence(v: Vision, now = new Date()): boolean {
  const cy = contractYear(v, now);
  if (cy && now.getFullYear() - cy >= 20) return true;
  const yes = /^y/i.test(str(v.vintage));
  return yes && !!(str(v.era) || str(v.yearManufactured) || str(tagOf(v).dateCode) || /(©|\(c\)|copyright)\s*(19|20)\d\d|\b(19[5-9]\d)\b/i.test(str(v.tagText)));
}

/** The label's model/designation and extra buyer search words, for the title. */
// Era words ("Vintage", "80s", "Vietnam Era", "Y2K", "1970s") claim an age.
// eBay requires item details to be accurate, so they only reach the title
// when there's evidence (vintageEvidence); otherwise they're dropped.
const ERA_WORD = /\b(vintage|retro|antique|era|y2k|(19|20)?[0-9]0'?s|(19|20)[0-9]{2}s?|vietnam|korean war|wwii|ww2|world war)\b/i;

export function titleExtras(v: Vision, now = new Date()): { model: string | null; keywords: string[] } {
  const model = str(v.model) || null;
  const evidence = vintageEvidence(v, now);
  const keywords = Array.isArray(v.keywords)
    ? (v.keywords as unknown[]).map(str).filter(Boolean).filter((k) => evidence || !ERA_WORD.test(k)).slice(0, 8)
    : [];
  return { model, keywords };
}

const specific = (v: Vision, k: string) => str(((v.specifics ?? {}) as Record<string, unknown>)[k]);

export async function enrichListing(apiKey: string, seen: Vision, history: HistoryLookup | null = null, teeChart: TeeChart | null = null): Promise<EnrichedListing> {
  // A tag that says "Youth M" makes it a kids' item everywhere (kids-tag.ts).
  const kids = kidsTag(seen);
  const v = withKidsTag(seen);
  const facts = visionFacts(v);
  const hints = { team: specific(v, "Team") || null, league: specific(v, "League") || null, player: specific(v, "Player") || null };
  const titleForCategory = fitTitle(facts.title) || [facts.brand, facts.item_type].filter(Boolean).join(" ");
  const kind = classifyGarment(facts.item_type, titleForCategory, hints);

  // Garment-aware category (never a pants leaf for a jersey); flagged when unsure.
  const cat = await chooseCategory({ title: titleForCategory, itemType: facts.item_type, brand: facts.brand, department: facts.department, ...hints })
    .catch(() => null);
  const categoryId = cat?.categoryId ?? null;
  const defsAll = categoryId ? await fetchAspectDefs(categoryId) : [];
  // Only this category's aspects that fit the garment (required ones always kept).
  const defs = defsForKind(defsAll, kind);
  const required = defs.filter((d) => d.required).map((d) => d.name);
  const only = { onlyKnown: defs.length > 0 };

  // Measurements only for this kind of garment (no inseam on a top).
  const allowedKeys = measurementKeysFor(kind);
  // Tape-measure photos: only confident, plausible values are filled; the rest is left blank and flagged.
  const tape = readTapeMeasurements(v, allowedKeys);
  const ms = tape.measurements;
  const evidence = vintageEvidence(v);

  const photoFeatures = [...(visionSpecifics(v)["Features"] ?? []), ...(visionSpecifics(v)["Accents"] ?? [])];
  const baseMerge = mergeAspects([aspectsFromDraft(facts), visionSpecifics(v), measurementAspects(ms, defs)], defs, only);
  const base = sanitizeForItem(baseMerge.aspects, kind, { vintageEvidence: evidence, photoFeatures, requiredAspects: required }).aspects;

  // Pass B: fill the category's own schema (enums for eBay values) from
  // the Pass A facts only. Anything without evidence comes back null.
  let ai: Aspects = {};
  const passAFacts = {
    ...facts, tag: tagOf(v), tagText: str(v.tagText), printedText: str(v.printedText), era: str(v.era) || eraFromYear(contractYear(v)) || "", model: str(v.model), flaws: str(v.flaws),
    seenFeatures: photoFeatures, specifics: v.specifics ?? {}, measurements: measurementLines(ms),
  };
  // "AI learns your history" (off by default): the seller's own similar listings, as wording reference only.
  const hist = history ? history({ brand: facts.brand, itemType: facts.item_type }) : null;
  if (defs.length > 0) {
    try {
      const sch = buildAspectSchema(defs);
      const res = (await openAIPost(apiKey, {
        model: textModel(),
        max_tokens: 1500,
        response_format: { type: "json_schema", json_schema: { name: "item_specifics", strict: true, schema: sch.schema } },
        messages: [{ role: "user", content: passBPrompt(passAFacts, `${facts.item_type || kind}${hints.team ? ` (${hints.team})` : ""}${cat?.categoryPath ? ` — eBay category: ${cat.categoryPath}` : ""}`) + (hist ? `\n\n${hist.promptBlock}` : "") }],
      })) as { choices?: { message?: { content?: string } }[] };
      const raw = parseSchemaAnswer(JSON.parse(res.choices?.[0]?.message?.content ?? "{}"), sch);
      // Visual aspects only if the photo step actually reported that value.
      const factsText = JSON.stringify(passAFacts).toLowerCase();
      for (const k of Object.keys(raw)) {
        if (!PHOTO_ONLY_ASPECTS.has(k.toLowerCase())) continue;
        raw[k] = raw[k].filter((x) => factsText.includes(x.toLowerCase()));
        if (!raw[k].length) delete raw[k];
      }
      // Size only from a tag (Dec 18, 2026: the text model copied "XL" from a
      // title the photo step guessed, over a faded 2XL tag). Without a tag
      // size, noTagFill picks it from the tape and says so on the card.
      if (!tagEvidence(v).sizeFromTag && !str(v.size)) for (const k of Object.keys(raw)) if (k.toLowerCase() === "size") delete raw[k];
      ai = sanitizeForItem(raw, kind, { vintageEvidence: evidence, photoFeatures, requiredAspects: required }).aspects;
    } catch {
      ai = {};
    }
  }

  // Photo-read facts win over the text model's mapping. Every value is
  // validated against eBay's list for this category (server = source of truth).
  const merged0 = mergeAspects([ai, base], defs, only);
  const deduped = dedupeAspects(merged0.aspects, defs.map((d) => d.name));
  // Items with no tag: Brand "Unbranded" / Size from the tape (said on the card), never a dead end.
  const tagEv = tagEvidence(v);
  const noTag = noTagFill(deduped, defs, { brandFromTag: tagEv.brandFromTag, sizeFromTag: tagEv.sizeFromTag, tagSeen: tagSeen(v), kind, title: titleForCategory, itemType: facts.item_type, measurements: ms, material: facts.material ?? null, teeChart });
  const merged = { ...merged0, aspects: noTag.aspects, missingRequired: missingRequiredAspects(noTag.aspects, defs) };
  const rejected = [...baseMerge.dropped, ...merged0.dropped]
    // Only worth a word when eBay needs that field and it's still empty; an
    // optional field with an odd value is simply left out (it never blocks).
    .filter((d) => defs.some((x) => x.name === d.name && x.mode === "SELECTION_ONLY" && x.required) && !(merged.aspects[d.name]?.length))
    .map((d) => `${d.name}: "${d.value}" isn't one of eBay's values — pick one from the list.`);
  const issues = [...measurementFlagIssues(tape), ...consistencyIssues({ title: titleForCategory, kind, categoryPath: cat?.categoryPath ?? null, aspects: merged.aspects, measurementKeys: ms.map((m) => m.key) }), ...new Set(rejected)];
  issues.push(...noTag.notes);
  // The size was corrected from the tag's chest range / a closer look: said once on the card.
  if (str(v.sizeNote)) issues.push(str(v.sizeNote));
  if (cat?.needsReview) issues.unshift("Couldn't find an eBay category that clearly fits this item — please choose one.");
  // Possible reprint/bootleg (plan item 16): a warning to check before listing as original/vintage.
  if (str(v.reprintSigns)) issues.push(`Check it's not a reprint: ${str(v.reprintSigns).slice(0, 140)}`);
  // SEO title from the validated specifics (never contradicts them); the
  // AI's own title only if the specifics are too thin to build one.
  const ev = tagEvidence(v);
  const subject = titleSubject({ subject: str(v.subject), printedText: str(v.printedText), aspects: merged.aspects });
  const evWithSubject = { ...ev, subject: subject || null };
  const era = evidence ? str(v.era) || eraFromYear(contractYear(v)) : null;
  const composed = seoTitle(merged.aspects, { vintage: evidence, era, singleStitch: ev.singleStitch, graphic: /graphic/i.test(str(v.pattern)) || !!str(v.printedText) && kind === "top", subject, deptWord: kids?.word ?? null, ...titleExtras(v) });
  const titled = ensureSubjectInTitle(composed.split(" ").length >= 4 ? composed : chooseTitle(v, merged.aspects), subject, merged.aspects["Brand"]?.[0]);
  // Free check (Dec 13, 2026): long sleeve in the title, graphic != Solid, no "Organic" fabric, brand spelling, filler words.
  const checked = harmonizeListing({ title: titled, aspects: merged.aspects });
  const finalTitle = eraFirst(kids ? kidsTitle(checked.title, kids) : checked.title, merged.aspects["Brand"]?.[0]);
  merged.aspects = checked.aspects;
  merged.missingRequired = missingRequiredAspects(merged.aspects, defs);
  return {
    categoryId,
    categoryPath: cat?.categoryPath ?? null,
    categoryNeedsReview: !!cat?.needsReview,
    garmentKind: kind,
    issues,
    itemSpecifics: merged.aspects,
    missingRequired: merged.missingRequired,
    aspectDefs: defsForClient(defs),
    measurementsList: ms,
    measurementConfidence: tape.confidence,
    measurementFlags: tape.flags,
    tapeDetected: tape.tapeDetected,
    suggestedTitle: finalTitle,
    ...(checked.fixes.length ? { checkFixes: checked.fixes } : {}),
    evidence: evWithSubject,
    confidence: assessConfidence({
      categoryNeedsReview: !!cat?.needsReview,
      issues,
      missingRequired: merged.missingRequired,
      titleIssues: titleIssues(finalTitle, merged.aspects, { subject }),
      brandFromTag: ev.brandFromTag,
      brandUnbranded: /^unbranded$/i.test(merged.aspects["Brand"]?.[0] ?? ""),
      sizeFromTag: ev.sizeFromTag,
      hasMeasurements: ms.length > 0,
    }),
  };
}

/** Back-compat: flatten nested measurements to the old top-level fields the UI reads. */
export function flattenVision(v: Vision): Vision {
  const m = (v.measurements && typeof v.measurements === "object" ? v.measurements : {}) as Record<string, unknown>;
  return {
    ...v,
    pitToPit: v.pitToPit ?? m.pitToPit ?? "",
    length: v.length ?? m.length ?? "",
    waist: v.waist ?? m.waist ?? "",
    inseam: v.inseam ?? m.inseam ?? "",
  };
}

/**
 * Vision answer → full listing data. Category specifics need the seller's
 * eBay connection; without it the vision fields are returned as before.
 * Never throws: a failed enrichment just means fewer filled specifics.
 */
export async function enrichVisionResult(
  apiKey: string,
  vision: Vision,
  runWithEbay: (<T>(fn: () => Promise<T>) => Promise<T>) | null,
  history: HistoryLookup | null = null,
  teeChart: TeeChart | null = null,
): Promise<Vision & Partial<EnrichedListing> & { measurementLines?: string[]; historyHint?: string }> {
  const v0 = dropGuessedSize(withKidsTag(flattenVision(vision)));
  // The buyer summary must agree with the print (a "2002" on a "2005" shirt is dropped) and
  // can't say "vintage" without evidence: one short factual sentence (description-tighten.ts).
  const v = {
    ...v0,
    description: tightenSummary(str(v0.description), {
      // What's printed is the truth; the AI's own title only counts when nothing is printed.
      reference: [str(v0.printedText) ? "" : str(v0.suggestedTitle), str(v0.printedText), str(v0.subject), str(tagOf(v0).dateCode), str(v0.tagText)].join(" "),
      vintageEvidence: vintageEvidence(v0),
    }),
  };
  // Without eBay (no garment kind yet) the same confidence rules apply to every measurement.
  const tape = readTapeMeasurements(v, new Set());
  const plain = () => ({
    ...withTrustedTopLevel(v, tape.measurements),
    suggestedTitle: visionOnlyTitle(v),
    measurementsList: tape.measurements,
    measurementLines: measurementLines(tape.measurements),
    measurementConfidence: tape.confidence,
    measurementFlags: tape.flags,
    tapeDetected: tape.tapeDetected,
  });
  const h = history ? history({ brand: str((v0 as Record<string, unknown>).brand), itemType: str((v0 as Record<string, unknown>).itemType) }) : null;
  const hint = h ? { historyHint: historyHintText(h) } : {};
  if (!runWithEbay) return { ...plain(), ...hint };
  try {
    const e = await runWithEbay(() => enrichListing(apiKey, v, history, teeChart));
    // A size label read as the brand ("XXX") never stays in the brand field (Dec 13, 2026: SKU 1753).
    const top = withTrustedTopLevel(v, e.measurementsList) as Vision & { brand?: unknown };
    const brandFix = typeof top.brand === "string" && isSizeLikeBrand(top.brand) ? { brand: "" } : {};
    // The size chip and drafts.size follow the listing's Size when the photo step left it empty.
    const sizeFill = !str(top.size) && e.itemSpecifics?.["Size"]?.[0] ? { size: e.itemSpecifics["Size"][0] } : {};
    return { ...top, ...e, ...brandFix, ...sizeFill, measurementLines: measurementLines(e.measurementsList), ...hint };
  } catch {
    return { ...plain(), ...hint };
  }
}

/**
 * "Change category" on the review screen: re-check the current specifics
 * against the newly chosen category, drop what doesn't belong, and fill
 * what the category recommends from the facts already known (no photos).
 */
export async function refillForCategory(
  apiKey: string | null,
  input: { categoryId: string; categoryPath: string | null; title: string; itemType: string | null; aspects: Aspects },
): Promise<Pick<EnrichedListing, "categoryId" | "categoryPath" | "categoryNeedsReview" | "garmentKind" | "issues" | "itemSpecifics" | "missingRequired" | "aspectDefs">> {
  const first = (k: string) => input.aspects[k]?.[0] ?? null;
  const kind = classifyGarment(input.itemType ?? first("Type"), input.title, { team: first("Team"), league: first("League"), player: first("Player") });
  const defs = defsForKind(await fetchAspectDefs(input.categoryId), kind);
  const required = defs.filter((d) => d.required).map((d) => d.name);
  const only = { onlyKnown: defs.length > 0 };
  const evidence = !!input.aspects["Vintage"]?.length;
  const base = sanitizeForItem(mergeAspects([input.aspects], defs, only).aspects, kind, { vintageEvidence: evidence, requiredAspects: required }).aspects;
  let ai: Aspects = {};
  const ask = aspectsToAsk(defs, base);
  if (apiKey && ask.length) {
    try {
      const res = (await openAIPost(apiKey, {
        model: textModel(),
        max_tokens: 1000,
        response_format: { type: "json_schema", json_schema: { name: "item_specifics", strict: true, schema: FILL_SCHEMA } },
        messages: [{ role: "user", content: fillPrompt({ title: input.title, itemType: input.itemType, known: base }, ask, `${input.itemType ?? kind} — eBay category: ${input.categoryPath ?? input.categoryId}`) }],
      })) as { choices?: { message?: { content?: string } }[] };
      const raw = parseAiAspects(JSON.parse(res.choices?.[0]?.message?.content ?? "{}"));
      for (const k of Object.keys(raw)) if (PHOTO_ONLY_ASPECTS.has(k.toLowerCase())) delete raw[k];
      ai = sanitizeForItem(raw, kind, { vintageEvidence: evidence, requiredAspects: required }).aspects;
    } catch {
      ai = {};
    }
  }
  const merged0 = mergeAspects([ai, base], defs, only);
  const merged = { ...merged0, aspects: dedupeAspects(merged0.aspects, defs.map((d) => d.name)) };
  return {
    categoryId: input.categoryId,
    categoryPath: input.categoryPath,
    categoryNeedsReview: false,
    garmentKind: kind,
    issues: consistencyIssues({ title: input.title, kind, categoryPath: input.categoryPath, aspects: merged.aspects }),
    itemSpecifics: merged.aspects,
    missingRequired: merged.missingRequired,
    aspectDefs: defsForClient(defs),
  };
}
