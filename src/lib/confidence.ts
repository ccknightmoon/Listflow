// "Ready" vs "Needs a look" for the upload → List flow. Content-only score
// (photos/price are checked separately by listing-readiness at list time).
// Ready = score ≥ READY_SCORE and no blocking reason.

export const READY_SCORE = 80;

export interface ConfidenceInput {
  categoryNeedsReview?: boolean;
  issues?: string[]; // self-check + rejected values
  missingRequired?: string[];
  titleIssues?: string[];
  /** Brand read from a tag/label (vs. guessed from the look). */
  brandFromTag?: boolean;
  brandUnbranded?: boolean;
  sizeFromTag?: boolean;
  hasMeasurements?: boolean;
  photoCount?: number;
}

export interface ConfidenceReason { field: string; message: string; blocking: boolean; points: number }
export interface Confidence { score: number; ready: boolean; status: "ready" | "needs-look"; reasons: ConfidenceReason[] }

export function assessConfidence(i: ConfidenceInput): Confidence {
  const reasons: ConfidenceReason[] = [];
  // Fields Listflow filled by itself (Unbranded, size from the tape, a value
  // from the title): done, nothing for the seller to read (Sel, Dec 12).
  const autoFilled = (x: string) => /^No (brand|size) tag seen, so\b/.test(x) || /^[\w &]+ set to .+?( from the item's title|, the usual fabric)/.test(x) ||
    // Size settled from the tag's own chest range / a closer look (Dec 18, 2026).
    /^Size \S+ (from the tag's|from a closer look|read from a closer look)/.test(x);
  // A tag was there but its size couldn't be read: the size is a guess, so the card says it (never silent).
  const sizeUnread = (i.issues ?? []).some((x) => /^Couldn't read the size on the tag/.test(x));
  const sizeAuto = (i.issues ?? []).some((x) => /^No size tag seen, so\b/.test(x));
  const add = (field: string, message: string, points: number, blocking = false) => reasons.push({ field, message, points, blocking });
  if (i.categoryNeedsReview) add("Category", "Confirm the eBay category", 40, true);
  for (const x of i.issues ?? []) {
    if (autoFilled(x)) continue;
    if (/^Category looks wrong/.test(x)) add("Category", x, 40, true);
    else if (/isn't one of eBay's values/.test(x)) add(x.split(":")[0], x, 15, true);
    // Untagged items (Brand "Unbranded" / Size from the tape): shown, but scored once below, not twice.
    else if (/^No (brand|size) tag seen/.test(x)) add(/^No brand/.test(x) ? "Brand" : "Size", x, 0);
    else if (/^Couldn't read the size on the tag/.test(x)) add("Size", x, 20);
    // The tape sits on the line between two of the seller's sizes: shown on the card (Dec 29, 2026).
    else if (/^Between \S+ and \S+ by the measurements/.test(x)) add("Size", x, 15);
    else add("Specifics", x, 10);
  }
  for (const m of i.missingRequired ?? []) add(m, `${m} is required by eBay — fill it in`, 20, true);
  for (const t of i.titleIssues ?? []) add("Title", t, 15, true);
  if (!i.brandFromTag && !i.brandUnbranded) add("Brand", "Brand wasn't read from a tag — check it", 15);
  if (!i.sizeFromTag && !sizeAuto && !sizeUnread) {
    // No tag is normal for used clothing: a size taken from the tape costs less than a guess.
    if (i.hasMeasurements) add("Size", "No size tag: check the size against the measurements", 10);
    else add("Size", "Size wasn't read from a tag — check it", 15);
  }
  if (i.photoCount != null && i.photoCount < 2) add("Photos", "Only one photo", 10);
  const score = Math.max(0, 100 - reasons.reduce((s, r) => s + r.points, 0));
  const ready = score >= READY_SCORE && !reasons.some((r) => r.blocking);
  return { score, ready, status: ready ? "ready" : "needs-look", reasons };
}
