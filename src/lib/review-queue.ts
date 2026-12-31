// Swipe-to-approve review queue (browser-safe, pure). Works on the server
// queue's items (/batches): one card per finished draft, flagged fields
// only, approve / hold back, then "List all Ready".
//
// What gets listed: every item Sel approved, plus every item the server
// already marked Ready that Sel didn't hold back. Items never reviewed keep
// the server's verdict, so "List all Ready" works with or without a review.
import type { EraHint } from "./era";
import type { QuickResult } from "./quick-questions";
import type { JobRow } from "./jobs/client";
import type { ListingProblem } from "./listing-problem-fix";

export type Decision = "approve" | "hold";
export type Decisions = Record<string, Decision>;

/** A photo shown on the card as proof; tapping only looks at it. */
export interface ProofPhoto {
  src: string;
  /** Backups tried in order if it won't load. */
  alts?: string[];
}

export interface ReviewItem {
  draftId: string;
  title: string;
  thumbnail: string | null;
  price: number | null;
  /** Best Offer floor saved with the draft (null = no offers). */
  floor?: number | null;
  /** The seller typed this floor: it stays put when the price changes. */
  floorTyped?: boolean;
  /** Settings % for this kind of item (missing = the saved floor's own %). */
  floorPercent?: number | null;
  /** What the seller paid: the floor never goes under it. */
  cost?: number | null;
  /** Server's verdict when the draft was made. */
  ready: boolean;
  /** The flagged fields (blocking reasons), in plain English. */
  reasons: string[];
  /** The same reasons as one-tap questions, and what's left in words (quick-questions.ts). */
  quick?: QuickResult;
  /** Quick facts shown as chips (the usual clothing mistakes). */
  size?: string | null;
  condition?: string | null;
  brand?: string | null;
  /** eBay's size list for this category (missing = any size may be typed). */
  sizeOptions?: string[] | null;
  /** Proof beside what was read (Dec 23): the tag photo beside brand and size,
   * the SKU photo beside the number. null = looked, none; missing = not known. */
  tagPhoto?: ProofPhoto | null;
  skuPhoto?: ProofPhoto | null;
  /** The AI's hunch about age with its clue: offered as a button, never applied by itself. */
  eraHint?: EraHint | null;
  flaws?: string | null;
  /** One line: "Measurements: ...". */
  measurements?: string | null;
  /** Backups for the main picture, tried in order if it won't load. */
  thumbnailAlts?: string[];
  /** All of the item's photos, cover first (batch upload). */
  photos?: string[];
  /** Full-size copies for the photo viewer (same order); falls back to photos. */
  fullPhotos?: string[];
  /** Per photo (same order): backups tried in order if it won't load. */
  photoAlts?: string[][];
  /** The item's SKU (null = none saved; undefined = not known yet). */
  sku?: string | null;
  /** The number this item should have (its SKU photo, or the run): one tap to use it. */
  skuSuggest?: string | null;
  /** Why it didn't list, with the fixes (listing-problem-fix.ts). Shown first on the card. */
  problem?: ListingProblem | null;
  /** Being sent right now ("Listing it now…"): nothing to decide. */
  busy?: string | null;
}

/** Each draft's newest failed listing in this batch: draft id -> job. */
export function failedPublishes(jobs: JobRow[]): Map<string, JobRow> {
  const out = new Map<string, JobRow>();
  for (const j of jobs) {
    if (j.kind !== "publish" || j.status !== "dead") continue;
    const id = j.item_key.replace(/^auto-/, "");
    const had = out.get(id);
    if (!had || had.updated_at < j.updated_at) out.set(id, j);
  }
  return out;
}

/** Finished, not-yet-listed drafts from a batch's jobs, in item order. */
export function reviewItemsFromJobs(jobs: JobRow[]): ReviewItem[] {
  // A listing that failed is still the seller's to fix (Dec 30): only one
  // that's listed or on its way leaves the review.
  const published = new Set(jobs.filter((j) => j.kind === "publish" && j.status !== "canceled" && j.status !== "dead").map((j) => j.item_key.replace(/^auto-/, "")));
  return jobs
    .filter((j) => j.kind === "analyze" && j.status === "done" && j.draft_id && !j.result?.listedNow && !published.has(j.draft_id) && !(j.result as { joined?: unknown } | null)?.joined)
    .sort((a, b) => a.item_key.localeCompare(b.item_key))
    .map((j) => ({
      draftId: j.draft_id as string,
      title: j.result?.title || `Item ${j.item_key}`,
      thumbnail: j.result?.thumbnail ?? null,
      price: typeof j.result?.price === "number" ? j.result.price : null,
      floor: typeof (j.result as { floor?: unknown } | null | undefined)?.floor === "number" ? ((j.result as { floor: number }).floor) : null,
      ready: !!j.result?.ready,
      reasons: j.result?.reasons ?? [],
      ...(j.result?.tagPhoto ? { tagPhoto: { src: j.result.tagPhoto } } : {}),
      ...(j.result?.skuPhoto ? { skuPhoto: { src: j.result.skuPhoto } } : {}),
      ...(typeof (j.result as { sku?: unknown } | null | undefined)?.sku === "string" ? { sku: (j.result as { sku: string }).sku } : {}),
    }));
}

export function willList(item: ReviewItem, decisions: Decisions): boolean {
  const d = decisions[item.draftId];
  if (d === "approve") return true;
  if (d === "hold") return false;
  return item.ready;
}

export function draftIdsToList(items: ReviewItem[], decisions: Decisions): string[] {
  return items.filter((it) => !it.busy && !it.problem && willList(it, decisions)).map((it) => it.draftId);
}

/** First item at or after `from` that hasn't been decided yet (else -1). */
export function nextUndecided(items: ReviewItem[], decisions: Decisions, from = 0): number {
  for (let i = Math.max(0, from); i < items.length; i++) if (!decisions[items[i].draftId]) return i;
  return -1;
}

/**
 * Keeps the queue's order stable while it's open (Dec 2026 fix): items that
 * finish later are added at the end instead of shifting every card along.
 * Items that are gone (listed/removed) drop out; the rest keep their place.
 * With `current` (Dec 23): cards up to the one on screen stay put and the
 * rest follow the batch's own order, so late ones still come up in SKU order.
 */
export function stableOrder(prev: string[], items: ReviewItem[], current?: string | null): string[] {
  const at = current ? prev.indexOf(current) : -1;
  if (at >= 0) {
    const all = items.map((i) => i.draftId);
    const live = new Set(all);
    const head = prev.slice(0, at + 1).filter((id) => live.has(id));
    const seen = new Set(head);
    const next = [...head, ...all.filter((id) => !seen.has(id))];
    return next.length === prev.length && next.every((id, k) => id === prev[k]) ? prev : next;
  }
  const now = new Set(items.map((i) => i.draftId));
  const kept = prev.filter((id) => now.has(id));
  const seen = new Set(kept);
  const added = items.map((i) => i.draftId).filter((id) => !seen.has(id));
  return added.length || kept.length !== prev.length ? [...kept, ...added] : prev;
}

/** Horizontal drag -> decision, once it's clearly sideways and far enough. */
export function swipeDecision(dx: number, dy: number, width: number): Decision | null {
  const threshold = Math.max(80, width * 0.25);
  if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.5) return null;
  return dx > 0 ? "approve" : "hold";
}

/**
 * Should the review open by itself (Dec 23: one screen, not a list and then a
 * review)? Once per batch, as soon as the batch's first item can be reviewed,
 * or a few others when that one is slow. Never while the seller is already
 * using the list, or while the batch still needs its SKU numbers.
 */
export function shouldOpenReview(s: { opened: boolean; usingList: boolean; busy: boolean; needsNumbers: boolean; items: ReviewItem[]; decisions: Decisions; firstDraftId: string | null; pending: number }): boolean {
  if (s.opened || s.usingList || s.busy || s.needsNumbers) return false;
  if (nextUndecided(s.items, s.decisions) === -1) return false;
  return s.pending === 0 || s.items.length >= 3 || s.items.some((i) => i.draftId === s.firstDraftId);
}

/** "Set a price" etc. -> does this card need the inline price field? */
export function needsPrice(item: ReviewItem): boolean {
  return item.price == null || item.price <= 0 || item.reasons.some((r) => /price/i.test(r));
}

export function parsePriceInput(raw: string): number | null {
  const n = Number(raw.replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0 || n > 100_000) return null;
  return Math.round(n * 100) / 100;
}

// Decisions survive a reload on this device (per batch). Best-effort only.
const KEY = (batchId: string) => `listflow:review:${batchId}`;

export function loadDecisions(batchId: string): Decisions {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY(batchId)) : null;
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Decisions = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (v === "approve" || v === "hold") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export function saveDecisions(batchId: string, d: Decisions): void {
  try {
    localStorage.setItem(KEY(batchId), JSON.stringify(d));
  } catch {
    // private mode / storage full: decisions just won't survive a reload
  }
}
