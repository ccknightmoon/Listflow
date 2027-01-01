import type { Condition } from "@/lib/pricing";
import { assessConfidence } from "@/lib/confidence";
import { titleIssues } from "@/lib/seo-title";
import { fitsLikeLine } from "@/lib/fits-like";
import type { RareHint } from "@/lib/rare-check";

// Shape of a single item's AI vision analysis, as returned by
// /api/analyze-item and /api/analyze-batch (see src/lib/vision-prompt.ts for
// the prompt that produces it). Previously duplicated near-identically in
// batch-upload/page.tsx and the draft editor.
export interface AiResult {
  /** Seller ticked "I checked it's genuine" (often-faked brand; plan item 16). */
  authenticityChecked?: boolean;
  /** The seller picked or confirmed the size: a hard-to-read tag isn't a doubt any more (Dec 31). */
  sizeChecked?: boolean;
  /** The tag says a child's size; the seller sells it as an adult size on purpose (kids-tag.ts). */
  kidsOk?: boolean;
  /** "AI learns your history" (release/v3): e.g. "You've listed 4 like this before (2 sold), typical $32.00." */
  historyHint?: string;
  itemType: string;
  brand: string;
  color: string;
  size: string;
  condition: Condition;
  flaws: string;
  suggestedTitle: string;
  style?: string;
  material?: string;
  sleeveLength?: string;
  neckline?: string;
  fit?: string;
  pattern?: string;
  description?: string;
  vintage?: string;
  /** The AI's hunch about age and the clue it saw: only offered as a button on the review card (era.ts). */
  eraGuess?: string;
  eraGuessWhy?: string;
  /** What makes it worth far more than an ordinary one, in the AI's words: only ever asked about (rare-check.ts). */
  rare?: RareHint;
  theme?: string;
  character?: string;
  characterFamily?: string;
  yearManufactured?: string;
  season?: string;
  pitToPit?: string;
  length?: string;
  waist?: string;
  inseam?: string;
  // Listing quality (Nov 2026) — see src/lib/listing-enrich.ts
  department?: string;
  tagText?: string;
  era?: string;
  /** eBay category the specifics were filled for. */
  categoryId?: string | null;
  categoryPath?: string | null;
  categoryNeedsReview?: boolean;
  garmentKind?: string;
  /** Self-check contradictions (title vs category vs Type vs measurements). */
  issues?: string[];
  /** Ready / Needs a look (src/lib/confidence.ts). */
  confidence?: import("./confidence").Confidence;
  evidence?: { brandFromTag: boolean; sizeFromTag: boolean; materialFromTag?: boolean; countryFromTag?: boolean; singleStitch?: boolean; dateCode?: string | null; subject?: string | null };
  /** Category item specifics, eBay names → values. */
  itemSpecifics?: Record<string, string[]>;
  missingRequired?: string[];
  aspectDefs?: import("./item-specifics").AspectDef[];
  measurementsList?: import("./item-specifics").Measurement[];
  measurementLines?: string[];
  /** Tape-measure reading (src/lib/tape-measurements.ts): 0–1 per filled value. */
  measurementConfidence?: Partial<Record<import("./item-specifics").Measurement["key"], number>>;
  /** Values left blank on purpose (tape unclear / implausible / no tape photo). */
  measurementFlags?: import("./tape-measurements").MeasurementFlag[];
  tapeDetected?: boolean;
  /** AI's pick for the first eBay photo (0-based, in the order sent). See aiCoverIndex. */
  coverPhoto?: number | string;
  /** AI: where the whole item is on the cover photo ([l,t,r,b] 0-1000). See parseCoverBox. */
  coverBox?: unknown;
  tapePhotos?: number[];
  /** AI: photos of the brand/size tag (0-based, in the order sent), easiest to read first. */
  tagPhotos?: number[];
  /** Client only: the batch photo id of the tag, shown beside brand and size on the review card. */
  tagPhotoId?: number;
  /** AI: the photos show more than one item (a grouping mistake). */
  mixedItems?: boolean | string;
  otherItemPhotos?: number[];
  /** The seller said the photos are all one item (batch card), despite mixedItems. */
  mixedOk?: boolean;
  /** Client only: the batch photo id the AI picked as cover. */
  coverPhotoId?: number;
  /** Client only: the batch photo id coverBox belongs to (the AI cover, else the first photo sent). */
  coverBoxPhotoId?: number;
  /** Package typed on the review card (Shipping presets fill only what's empty). */
  packageOverride?: import("./shipping-presets").PackageFields | null;
}

/** What's stored in drafts.item_specifics (migration 027). */
export interface StoredSpecifics {
  categoryId: string | null;
  categoryPath?: string | null;
  categoryNeedsReview?: boolean;
  aspects: Record<string, string[]>;
  measurements: import("./item-specifics").Measurement[];
  /** The AI saw more than one item in the photos: listing waits until the seller says they're one item. */
  mixedPhotos?: boolean;
}

export const isMixedResult = (r: Pick<AiResult, "mixedItems"> | null | undefined) => !!r && (r.mixedItems === true || r.mixedItems === "true");

export function storedSpecificsFrom(r: Pick<AiResult, "categoryId" | "categoryPath" | "categoryNeedsReview" | "itemSpecifics" | "measurementsList" | "mixedItems"> | null | undefined, opts: { mixedOk?: boolean } = {}): StoredSpecifics | null {
  if (!r) return null;
  const mixed = isMixedResult(r) && !opts.mixedOk;
  if (!r.itemSpecifics && !r.measurementsList && !mixed) return null;
  return { categoryId: r.categoryId ?? null, categoryPath: r.categoryPath ?? null, categoryNeedsReview: !!r.categoryNeedsReview, aspects: r.itemSpecifics ?? {}, measurements: r.measurementsList ?? [], ...(mixed ? { mixedPhotos: true } : {}) };
}

export function formatMeasurements(r: AiResult): string {
  const line = formatMeasurementsOnly(r);
  const fits = line ? fitsLikeLine(r) : null;
  return fits ? `${line} ${fits}` : line;
}

function formatMeasurementsOnly(r: AiResult): string {
  if (r.measurementLines && r.measurementLines.length) return `Measurements: ${r.measurementLines.join(", ")}.`;
  const parts: string[] = [];
  if (r.pitToPit) parts.push(`Pit to pit: ${r.pitToPit}`);
  if (r.length) parts.push(`Length: ${r.length}`);
  if (r.waist) parts.push(`Waist: ${r.waist}`);
  if (r.inseam) parts.push(`Inseam: ${r.inseam}`);
  return parts.length > 0 ? `Measurements: ${parts.join(", ")}.` : "";
}

/** Notes about a size nobody could read for sure (no-tag.ts); answered once the seller picks one. */
const SIZE_DOUBT = /^(Couldn't read the size on the tag|Between \S+ and \S+ by the measurements|No size tag seen)/;

/**
 * Ready / Needs a look for an item as it is NOW (after the seller's edits):
 * same rules as the server, re-run on the current title and specifics.
 */
export function currentConfidence(r: Pick<AiResult, "evidence" | "missingRequired" | "issues" | "categoryNeedsReview" | "suggestedTitle" | "itemSpecifics" | "sizeChecked">, photoCount?: number) {
  const aspects = r.itemSpecifics ?? {};
  return assessConfidence({
    categoryNeedsReview: r.categoryNeedsReview,
    issues: r.sizeChecked ? r.issues?.filter((x) => !SIZE_DOUBT.test(x)) : r.issues,
    missingRequired: r.missingRequired,
    titleIssues: titleIssues(r.suggestedTitle ?? "", aspects, { subject: r.evidence?.subject }),
    brandFromTag: !!r.evidence?.brandFromTag,
    brandUnbranded: /^unbranded$/i.test(aspects["Brand"]?.[0] ?? ""),
    sizeFromTag: !!r.evidence?.sizeFromTag || !!r.sizeChecked,
    photoCount,
  });
}
