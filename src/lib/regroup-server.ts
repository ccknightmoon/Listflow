// Check photos (Dec 15, 2026), server side: loads a batch's items with their
// photos, and saves a new layout with every safety rule checked again here
// (the screen's checks are only a convenience). See src/lib/photo-groups.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { layoutProblems, regroupPlan, type PhotoItem, type PhotoLayout, type RegroupPlan } from "@/lib/photo-groups";
import { sanitizeStoredSpecifics } from "@/lib/item-specifics";

export interface CheckItem extends PhotoItem {
  draftId: string;
  itemKey: string;
  jobId: string;
  title: string;
  sku: string | null;
  updatedAt: string;
  /** The item is held: the AI or the grouping had a doubt about its photos. */
  flagged: boolean;
  /** Why (from the batch), shown on the card. */
  note: string | null;
  /** Photos where the split by look wasn't sure (amber ring). */
  unsure: string[];
}

export interface CheckLoad {
  /** Something in the batch is still running: moving photos now could mix things up. */
  busy: boolean;
  items: CheckItem[];
}

interface JobLite {
  id: string;
  item_key: string;
  kind: string;
  status: string;
  draft_id: string | null;
  input?: Record<string, unknown> | null;
  result?: Record<string, unknown> | null;
}

interface DraftLite {
  id: string;
  title: string | null;
  custom_sku: string | null;
  photo_urls: string[] | null;
  updated_at: string;
  ebay_listing_id: string | null;
  ebay_scheduled_for?: string | null;
  lot_parent_id?: string | null;
  lot_items?: unknown;
  item_specifics?: unknown;
}

const ACTIVE = new Set(["queued", "running"]);

/** Why an item can't change, or null. */
export function lockReason(d: DraftLite, beingListed: boolean): string | null {
  if (d.ebay_listing_id) return "listed";
  if (d.ebay_scheduled_for) return "scheduled";
  if (d.lot_parent_id) return "lotted";
  if (Array.isArray(d.lot_items) && d.lot_items.length) return "lot";
  if (beingListed) return "being listed";
  return null;
}

/**
 * The batch's items in shot order (analyze job key), one per draft. Pure, so
 * the screen's data and the server's check come from the same rules.
 */
export function buildCheckItems(jobs: JobLite[], drafts: Map<string, DraftLite>): CheckLoad {
  const busy = jobs.some((j) => ACTIVE.has(j.status) && (j.kind === "group" || j.kind === "analyze"));
  const listing = new Set(
    jobs.filter((j) => j.kind === "publish" && ACTIVE.has(j.status)).map((j) => (j.item_key.startsWith("auto-") ? j.item_key.slice(5) : j.item_key)),
  );
  const byDraft = new Map<string, JobLite>();
  for (const j of [...jobs].sort((a, b) => a.item_key.localeCompare(b.item_key))) {
    if (j.kind !== "analyze" || j.status !== "done" || !j.draft_id || j.result?.joined) continue;
    if (!byDraft.has(j.draft_id)) byDraft.set(j.draft_id, j);
  }
  const items: CheckItem[] = [];
  for (const [draftId, j] of byDraft) {
    const d = drafts.get(draftId);
    if (!d) continue; // deleted
    const spec = (d.item_specifics && typeof d.item_specifics === "object" ? d.item_specifics : {}) as { mixedPhotos?: unknown; rereading?: unknown; unsurePhotos?: unknown };
    const photos = (d.photo_urls ?? []).filter((u): u is string => typeof u === "string" && !!u);
    if (!photos.length) continue; // nothing to check
    const reasons = Array.isArray(j.result?.reasons) ? (j.result!.reasons as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const check = typeof j.input?.checkPhotos === "string" ? (j.input.checkPhotos as string) : null;
    const flagged = spec.mixedPhotos === true || !!check;
    items.push({
      key: draftId,
      draftId,
      fromDraftId: null,
      photos,
      locked: lockReason(d, listing.has(draftId)),
      itemKey: j.item_key,
      jobId: j.id,
      title: d.title || `Item ${j.item_key}`,
      sku: d.custom_sku ?? null,
      updatedAt: d.updated_at,
      flagged,
      note: check ?? (spec.mixedPhotos === true ? "The AI thought these photos might be more than one item." : null) ?? reasons.find((r) => /photo/i.test(r)) ?? null,
      unsure: Array.isArray(spec.unsurePhotos) ? (spec.unsurePhotos as unknown[]).filter((u): u is string => typeof u === "string" && photos.includes(u)) : [],
    });
  }
  return { busy, items };
}

export async function loadCheckItems(db: SupabaseClient, userId: string, batchId: string): Promise<CheckLoad> {
  const { data: jobs, error } = await db
    .from("listing_jobs")
    .select("id, item_key, kind, status, draft_id, input, result")
    .eq("user_id", userId)
    .eq("batch_id", batchId)
    .is("input->backstop", null)
    .limit(2000);
  if (error) throw new Error(error.message);
  const rows = (jobs ?? []) as JobLite[];
  const ids = [...new Set(rows.filter((j) => j.kind === "analyze" && j.draft_id).map((j) => j.draft_id as string))];
  const drafts = new Map<string, DraftLite>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error: dErr } = await db
      .from("drafts")
      .select("id, title, custom_sku, photo_urls, updated_at, ebay_listing_id, ebay_scheduled_for, lot_parent_id, lot_items, item_specifics")
      .eq("user_id", userId)
      .in("id", ids.slice(i, i + 200));
    if (dErr) throw new Error(dErr.message);
    for (const d of (data ?? []) as DraftLite[]) drafts.set(d.id, d);
  }
  return buildCheckItems(rows, drafts);
}

export interface RegroupRequest {
  items: Array<{ draftId: string | null; fromDraftId: string | null; photos: string[] }>;
  removed: string[];
  /** The drafts as the screen loaded them (to catch edits made elsewhere). */
  loaded: Array<{ draftId: string; updatedAt: string }>;
  /** Items the seller opened on the screen (their "check the photos" hold is cleared). */
  looked: string[];
}

export class RegroupError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const strList = (v: unknown, max: number): string[] | null =>
  Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 1000) ? (v as string[]) : null;

/** Validates the browser's body shape (bounded, typed). */
export function parseRegroup(body: unknown): RegroupRequest | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 300) return null;
  const items: RegroupRequest["items"] = [];
  for (const raw of b.items as unknown[]) {
    if (!raw || typeof raw !== "object") return null;
    const it = raw as Record<string, unknown>;
    const photos = strList(it.photos, 200);
    if (!photos) return null;
    const draftId = typeof it.draftId === "string" ? it.draftId : null;
    const fromDraftId = typeof it.fromDraftId === "string" ? it.fromDraftId : null;
    if (!draftId && !fromDraftId) return null;
    items.push({ draftId, fromDraftId: draftId ? null : fromDraftId, photos });
  }
  const removed = strList(b.removed ?? [], 2000);
  const looked = strList(b.looked ?? [], 300);
  if (!removed || !looked || !Array.isArray(b.loaded) || b.loaded.length > 300) return null;
  const loaded: RegroupRequest["loaded"] = [];
  for (const raw of b.loaded as unknown[]) {
    const l = raw as Record<string, unknown> | null;
    if (!l || typeof l.draftId !== "string" || typeof l.updatedAt !== "string") return null;
    loaded.push({ draftId: l.draftId, updatedAt: l.updatedAt });
  }
  return { items, removed, loaded, looked };
}

/**
 * Checks a save against the batch as it is NOW. Throws RegroupError (409:
 * something changed, reload; 400: a rule is broken). Pure.
 */
export function checkRegroup(now: CheckLoad, req: RegroupRequest): { original: PhotoLayout; next: PhotoLayout; plan: RegroupPlan } {
  if (now.busy) throw new RegroupError("This batch is still being worked on. Wait until it finishes, then check the photos.", 409);
  const byDraft = new Map(now.items.map((it) => [it.draftId, it]));
  const loadedIds = new Set(req.loaded.map((l) => l.draftId));
  const changedElsewhere =
    req.loaded.length !== now.items.length ||
    now.items.some((it) => !loadedIds.has(it.draftId)) ||
    req.loaded.some((l) => byDraft.get(l.draftId)?.updatedAt !== l.updatedAt);
  if (changedElsewhere) throw new RegroupError("Something in this batch changed since you opened Check photos. Reload to see it, then make your changes again.", 409);

  const original: PhotoLayout = { items: now.items.map((it) => ({ key: it.key, draftId: it.draftId, fromDraftId: null, photos: it.photos, locked: it.locked })), removed: [] };
  const next: PhotoLayout = {
    items: req.items.map((it, i) => ({
      key: it.draftId ?? `new-${i}`,
      draftId: it.draftId,
      fromDraftId: it.fromDraftId,
      photos: it.photos,
      locked: it.draftId ? byDraft.get(it.draftId)?.locked ?? null : null,
    })),
    removed: req.removed,
  };
  const problems = layoutProblems(original, next);
  if (problems.length) throw new RegroupError(problems[0].message, 400);
  return { original, next, plan: regroupPlan(original, next) };
}

/** item_specifics after Check photos: holds cleared, re-read flag set when asked. */
export function specificsAfter(raw: unknown, reread: boolean): Record<string, unknown> | null {
  const s = sanitizeStoredSpecifics(raw) as Record<string, unknown> | null;
  const base = s ?? (reread ? { categoryId: null, aspects: {}, measurements: [] } : null);
  if (!base) return null;
  const out = { ...base };
  delete out.mixedPhotos;
  delete out.unsurePhotos;
  delete out.rereading;
  if (reread) out.rereading = true;
  return out;
}

/** Job key for a split item: sorts right after the item it came from. */
export function splitKey(fromKey: string, n: number, stamp: string): string {
  return `${fromKey}-s${stamp}${n}`.slice(0, 64);
}

/** Text fields a split item copies from its source until the AI reads it. */
export const SPLIT_COPY_COLUMNS = [
  "title", "brand", "color", "size", "condition", "flaws", "suggested_price", "avg_sold", "active_range_low", "active_range_high", "sell_odds",
  "item_type", "theme", "style", "material", "sleeve_length", "neckline", "fit", "pattern", "description", "vintage", "character", "character_family",
  "year_manufactured", "season", "store_category_id", "store_category_name", "cost_basis", "is_heavy", "shipping_cost", "shipping_mode", "best_offer_floor",
] as const;
