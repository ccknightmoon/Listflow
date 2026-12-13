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

export function autoListGate(i: AutoListInput): AutoListGate {
  const reasons: string[] = [];
  if (i.listedOrListing) reasons.push("Already listed");
  if (i.undone) reasons.push("You tapped Undo");
  if (!i.confidence.ready || i.confidence.score < AUTO_LIST_MIN_SCORE) reasons.push(`Confidence ${i.confidence.score} (needs ${AUTO_LIST_MIN_SCORE})`);
  for (const b of i.blockers) reasons.push(b);
  if (!i.priceOk) reasons.push("Price or floor needs fixing");
  const priceBacked = (i.priceSource === "own" && (i.ownCount ?? 0) >= 2)
    || (i.priceSource === "house" && (i.houseCount ?? 0) >= 3)
    || (i.priceSource === "comps" && (i.comparableActiveCount ?? 0) >= MIN_COMPS_FOR_AUTO);
  if (!priceBacked) reasons.push("Price isn't backed by your sales, 3+ of your similar listings, or 3+ eBay listings");
  if (i.priceWarning) reasons.push("Price flagged");
  if (i.duplicate) reasons.push("Looks like something you already have");
  if (i.requireSku && !i.hasSku) reasons.push("No SKU");
  if (i.ebayCheck === "error") reasons.push("eBay's check failed");
  const preOk = reasons.length === 0;
  return { ok: preOk && i.ebayCheck === "ok", needsEbayCheck: preOk && i.ebayCheck === undefined, reasons };
}

/** Fields to look at on a "needs a look" card, most important first (deduped). */
export function attentionFields(confidence: Confidence, blockers: string[], extra: string[] = []): string[] {
  const out: string[] = [];
  const add = (s: string) => { if (s && !out.includes(s)) out.push(s); };
  for (const r of [...confidence.reasons].sort((a, b) => Number(b.blocking) - Number(a.blocking) || b.points - a.points)) add(r.field);
  for (const b of blockers) {
    if (/price|floor/i.test(b)) add("Price");
    else if (/category/i.test(b)) add("Category");
    else if (/specific/i.test(b)) add("Specifics");
    else if (/title/i.test(b)) add("Title");
    else if (/photo/i.test(b)) add("Photos");
    else add(b.split(" ").slice(0, 3).join(" "));
  }
  for (const e of extra) add(e);
  return out;
}

/** "9:41" left of the Undo window. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
