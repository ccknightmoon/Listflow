// What stopped an item from listing, in plain words, with the quickest fix
// for each part (Sel, Dec 30, 2026: "Review" on a failed item opened an empty
// "All reviewed" page). Pure; the review card draws it, tests cover it.
//
// The steps come from the item as it is NOW, so a fixed one goes away by
// itself. The error text is only used for what the item can't show.
import type { FieldProblem } from "@/lib/listing-problems";
import { parseEbayFieldErrors } from "@/lib/listing-problems";
import { skuToConfirm } from "@/lib/sku-live-core";
import type { Decisions, ReviewItem } from "@/lib/review-queue";

export type ProblemStep =
  | { kind: "sku"; text: string }
  | { kind: "skuConfirm"; text: string; sku: string }
  | { kind: "field"; text: string; aspect: string; options: string[]; /** Only eBay's own values. */ strict: boolean }
  | { kind: "photos" | "duplicate" | "mixed"; text: string }
  | { kind: "connect"; text: string }
  | { kind: "price"; text: string }
  /** Needs the full card. */
  | { kind: "details"; text: string };

export interface ListingProblem {
  headline: string;
  /** What still has to be fixed; empty = try again. */
  steps: ProblemStep[];
  /** Shown when there's nothing to tap: what happened and what to do. */
  note: string | null;
}

export interface ProblemInput {
  /** The last try to list failed. */
  failed: boolean;
  /** Why (eBay's words or Listflow's). */
  error?: string | null;
  sku: string | null;
  requireSku: boolean;
  /** The seller already said yes to this SKU. */
  skuOk?: boolean;
  /** Required-but-empty and refused values, from the item's own fields. */
  fields: FieldProblem[];
  /** The item's current value(s) for a field eBay named (null = not known here). */
  currentValue?: (aspect: string) => string[] | null;
  /** All values eBay offers for a field (empty = free text). */
  optionsFor?: (aspect: string) => { options: string[]; strict: boolean };
  photosFailed?: boolean;
  duplicate?: string | null;
  mixed?: boolean;
  needsConnect?: boolean;
  /** getListingReadiness blockers. */
  blockers: string[];
}

const TRANSIENT = /no connection|connection|network|took too long|timed? ?out|try again|busy|too many|call limit|usage limit|temporar|internal error|\b(429|500|502|503|504|518)\b/i;
/** Listflow's own messages that a step above already covers. */
const OWN = /^(Before listing:|Possible duplicate|This item has no SKU|Some photos have not|Type the right SKU|Failed to save draft|Not auto-listed:)/i;
const FIELD_BLOCKER = /^(Fill eBay's required specifics|Pick eBay's )/;

export function listingProblem(p: ProblemInput): ListingProblem | null {
  const steps: ProblemStep[] = [];
  const error = (p.error ?? "").trim();
  if (p.failed && p.needsConnect) steps.push({ kind: "connect", text: "Listflow lost its link to eBay. Connect again, then list it." });
  if (p.requireSku && !p.sku) steps.push({ kind: "sku", text: "It has no SKU. Pick the number on its SKU photo." });
  const ask = p.failed ? skuToConfirm(error) : null;
  if (ask && !p.skuOk && p.sku && p.sku.toUpperCase() === ask.toUpperCase()) steps.push({ kind: "skuConfirm", sku: p.sku, text: `SKU ${p.sku} is on another item too. Use it anyway, or change it.` });
  const seen = new Set<string>();
  const field = (f: FieldProblem) => {
    const k = f.aspect.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    const all = p.optionsFor?.(f.aspect) ?? { options: f.options, strict: f.options.length > 0 };
    steps.push({
      kind: "field", aspect: f.aspect, options: all.options.length ? all.options : f.options, strict: all.strict,
      text: f.kind === "missing" ? `eBay needs ${f.aspect}.` : `eBay won't take "${f.value ?? ""}" for ${f.aspect}.`,
    });
  };
  p.fields.forEach(field);
  const named = p.failed ? parseEbayFieldErrors(error) : [];
  for (const f of named) {
    // Only while the item still has what eBay refused.
    const now = p.currentValue?.(f.aspect) ?? null;
    if (now && (f.kind === "missing" ? now.length > 0 : !now.some((v) => v.toLowerCase() === (f.value ?? "").toLowerCase()))) continue;
    field(f);
  }
  if (p.photosFailed) steps.push({ kind: "photos", text: "Some photos didn't upload." });
  if (p.mixed) steps.push({ kind: "mixed", text: "The photos look like more than one item." });
  if (p.duplicate) steps.push({ kind: "duplicate", text: p.duplicate });
  for (const b of p.blockers) {
    if (FIELD_BLOCKER.test(b) ? p.fields.length > 0 : /^Check the photos/.test(b) && p.mixed) continue;
    steps.push(/price|lowest offer/i.test(b) ? { kind: "price", text: `${b}.` } : { kind: "details", text: `${b}.` });
  }
  if (!p.failed) return steps.length ? { headline: "This can't list yet", steps, note: null } : null;
  if (steps.length) return { headline: "This didn't list", steps, note: null };
  const own = !error || OWN.test(error) || named.length > 0 || !!ask;
  if (own) return { headline: "Fixed", steps, note: "Nothing left to fix. Tap List it now." };
  if (TRANSIENT.test(error)) return { headline: "This didn't list", steps, note: `${error} Nothing is wrong with the item. Tap List it now to try again.` };
  return { headline: "This didn't list", steps: [{ kind: "details", text: error }], note: null };
}

/**
 * An approved item that didn't list isn't done: it counts as not reviewed
 * again, so the review opens on it instead of an empty page. "Skip" stays.
 */
export function decisionsWithProblems(decisions: Decisions, items: ReviewItem[]): Decisions {
  const open = items.filter((i) => i.problem && !i.busy && decisions[i.draftId] === "approve");
  if (!open.length) return decisions;
  const next = { ...decisions };
  for (const i of open) delete next[i.draftId];
  return next;
}
