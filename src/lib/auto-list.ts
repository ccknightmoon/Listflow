// Speed plan P1-7: which items can skip Sel's review, and what the others
// need. Pure. Auto-listing itself is OFF twice over (Settings → Listing
// speed "Auto-list Ready items" AND the server switch AUTO_LIST_ENABLED=1)
// and every auto-listed item first waits AUTO_LIST_DELAY_MS with an Undo.
import type { Confidence } from "@/lib/confidence";

/** Stricter than "Ready" (80): auto-listing needs 90+. */
export const AUTO_LIST_MIN_SCORE = 90;
export const MIN_COMPS_FOR_AUTO = 3;

export interface AutoListInput {
  confidence: Confidence;
  /** getListingReadiness(...).blockers */
  blockers: string[];
  priceOk: boolean;
  /** Price source from the autopilot (own history / comps / estimate). */
  priceSource?: "own" | "house" | "kind" | "comps" | "estimate";
  ownCount?: number;
  /** Similar own listings behind a "house" price. */
  houseCount?: number;
  comparableActiveCount?: number;
  priceWarning?: string;
  /** Duplicate catcher found anything (strong or weak). */
  duplicate: boolean;
  /** Check with eBay (VerifyAddFixedPriceItem). */
  ebayCheck?: "checking" | "ok" | "error";
  hasSku: boolean;
  requireSku: boolean;
  listedOrListing: boolean;
  /** Sel tapped Undo on this item. */
  undone: boolean;
}

export interface AutoListGate {
  /** Every check passed, eBay's included. */
  ok: boolean;
  /** Everything except eBay's check passed: run it. */
  needsEbayCheck: boolean;
  /** Plain-English reasons it can't be auto-listed. */
  reasons: string[];
}

type PriceBacking = Pick<AutoListInput, "priceSource" | "ownCount" | "houseCount" | "comparableActiveCount">;

/**
 * Real numbers behind the suggested price: 2+ own sales, 3+ own similar
 * listings, or 3+ eBay listings; or the seller's usual price for this kind of
 * item with 3+ eBay listings looked at (Dec 31, 2026: Sel kept 16 of the 23
 * usual prices listed since Dec 18 and moved 4 more by $5 or less, yet every
 * one was held as "a guess"). One that's far from eBay's prices still comes
 * with a price warning (price-autopilot.ts), and that holds the item.
 */
export function isPriceBacked(i: PriceBacking): boolean {
  return strictlyBacked(i) || (i.priceSource === "kind" && (i.comparableActiveCount ?? 0) >= MIN_COMPS_FOR_AUTO);
}

/** For listing without a look: never on the usual price for a kind alone. */
function strictlyBacked(i: PriceBacking): boolean {
  return (i.priceSource === "own" && (i.ownCount ?? 0) >= 2)
    || (i.priceSource === "house" && (i.houseCount ?? 0) >= 3)
    || (i.priceSource === "comps" && (i.comparableActiveCount ?? 0) >= MIN_COMPS_FOR_AUTO);
}

export interface ReadyInput extends PriceBacking {
  confidence: Confidence;
  /** getListingReadiness(...).blockers */
  blockers: string[];
  priceOk: boolean;
  priceWarning?: string;
  /** The seller typed or confirmed this price, so it isn't a guess any more. */
  sellerPriced: boolean;
  duplicate: boolean;
  hasSku: boolean;
  requireSku: boolean;
  /** Ship weight far off its type (weightLooksOff), in words. */
  weightOff?: string | null;
  /** The tag says a child's size, the setup an adult's (kids-tag.ts), in words. */
  kidsOff?: string | null;
}

export interface ReadyCheck {
  ready: boolean;
  /** What to check, in plain words, most important first. Empty when ready. */
  reasons: Array<{ field: string; message: string }>;
}

/**
 * "Ready to list" (Dec 23, 2026), one rule for the batch screen, the review
 * and the server queue: nothing left for the seller to fix or decide. Before,
 * Ready ignored a missing SKU and a price that was only a guess, so "Ready"
 * items stopped at List. eBay's own check is not part of it.
 */
export function readyCheck(i: ReadyInput): ReadyCheck {
  const reasons: ReadyCheck["reasons"] = [];
  const add = (field: string, message: string) => { if (!reasons.some((r) => r.message === message)) reasons.push({ field, message }); };
  if (i.requireSku && !i.hasSku) add("No SKU", "No SKU yet: type it in");
  if (i.kidsOff) add("Kids size", i.kidsOff);
  for (const r of i.confidence.reasons) if (r.blocking) add(r.field, r.message);
  for (const b of i.blockers) {
    const field = blockerField(b);
    // The same problem often comes from both checks: say it once.
    if (!reasons.some((r) => r.field === field)) add(field, b);
  }
  if (!i.priceOk && !reasons.some((r) => /price|floor|lowest offer/i.test(r.field))) add("Price", "Price or lowest offer needs fixing");
  if (!i.sellerPriced) {
    if (i.priceWarning) add("Price", i.priceWarning);
    else if (!isPriceBacked(i)) add("Price", "The price is a guess: check it");
  }
  if (i.weightOff) add("Weight", i.weightOff);
  if (i.duplicate) add("Duplicate", "Looks like something you already have");
  if (!i.confidence.ready && !reasons.length) {
    for (const r of [...i.confidence.reasons].sort((a, b) => b.points - a.points)) if (r.points > 0) add(r.field, r.message);
  }
  return { ready: i.confidence.ready && reasons.length === 0, reasons };
}

/** The confidence badge for a card, telling the same story as readyCheck. */
export function withReadyCheck(c: Confidence, check: ReadyCheck): Confidence {
  if (check.ready) return c;
  const own = new Set(check.reasons.map((r) => r.message));
  return {
    ...c, ready: false, status: "needs-look",
    reasons: [...check.reasons.map((r) => ({ ...r, blocking: true, points: 0 })), ...c.reasons.filter((r) => !own.has(r.message))],
  };
}

export function autoListGate(i: AutoListInput): AutoListGate {
  const reasons: string[] = [];
  if (i.listedOrListing) reasons.push("Already listed");
  if (i.undone) reasons.push("You tapped Undo");
  if (!i.confidence.ready || i.confidence.score < AUTO_LIST_MIN_SCORE) reasons.push(`Confidence ${i.confidence.score} (needs ${AUTO_LIST_MIN_SCORE})`);
  for (const b of i.blockers) reasons.push(b);
  if (!i.priceOk) reasons.push("Price or lowest offer needs fixing");
  if (!strictlyBacked(i)) reasons.push("Price isn't backed by your sales, 3+ of your similar listings, or 3+ eBay listings");
  if (i.priceWarning) reasons.push("Price flagged");
  if (i.duplicate) reasons.push("Looks like something you already have");
  if (i.requireSku && !i.hasSku) reasons.push("No SKU");
  if (i.ebayCheck === "error") reasons.push("eBay's check failed");
  const preOk = reasons.length === 0;
  return { ok: preOk && i.ebayCheck === "ok", needsEbayCheck: preOk && i.ebayCheck === undefined, reasons };
}

function blockerField(b: string): string {
  if (/price|floor|lowest offer/i.test(b)) return "Price";
  if (/category/i.test(b)) return "Category";
  if (/specific/i.test(b)) return "Specifics";
  if (/title/i.test(b)) return "Title";
  if (/photo/i.test(b)) return "Photos";
  return b.split(" ").slice(0, 3).join(" ");
}

/** Fields to look at on a "needs a look" card, most important first (deduped). */
export function attentionFields(confidence: Confidence, blockers: string[], extra: string[] = []): string[] {
  const out: string[] = [];
  const add = (s: string) => { if (s && !out.includes(s)) out.push(s); };
  for (const r of [...confidence.reasons].sort((a, b) => Number(b.blocking) - Number(a.blocking) || b.points - a.points)) add(r.field);
  for (const b of blockers) add(blockerField(b));
  for (const e of extra) add(e);
  return out;
}

/** "9:41" left of the Undo window. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
