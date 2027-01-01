// The listing_fixes table (migration 082) and what the Clean up screen shows
// of it. Server only; callers pass the signed-in seller's id.
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAllRows } from "@/lib/db-pages";
import { fixLines, findProblems, KIND_ORDER, needsPhotos, type CleanItem, type Fix, type FixKind } from "@/lib/listing-cleanup";
import { sanitizeStoredSpecifics, type Aspects } from "@/lib/item-specifics";

export type FixStatus =
  | "to_read" | "reading" | "ready" | "look" | "nothing"
  | "queued" | "sending" | "done" | "failed" | "undo_queued" | "undoing" | "undone" | "skipped";

export interface FixRow {
  user_id: string;
  draft_id: string;
  listing_id: string;
  status: FixStatus;
  kind: FixKind | null;
  sure: boolean;
  title: string | null;
  sku: string | null;
  thumbnail: string | null;
  price: number | string | null;
  fix: Fix | null;
  before: Fix | null;
  undo: Fix | null;
  notes: string[] | null;
  tag_photo: string | null;
  error: string | null;
  attempts: number;
  run_after: string;
  locked_until: string | null;
  done_at: string | null;
}

/** Undo is offered this long after a fix went to eBay. */
export const UNDO_DAYS = 7;

const MISSING = /listing_fixes.*(does not exist|schema cache)|could not find the table/i;
export const tableMissing = (e: { message?: string; code?: string } | null | undefined) => !!e && (e.code === "42P01" || e.code === "PGRST205" || MISSING.test(e.message ?? ""));

/** Suggestions ready for an OK (Home's to-do row). 0 before migration 082. */
export async function cleanupReadyCount(db: SupabaseClient, userId: string): Promise<number | null> {
  const { count, error } = await db.from("listing_fixes").select("draft_id, drafts!inner(id)", { count: "exact", head: true }).eq("user_id", userId).eq("status", "ready")
    // Sold or ended since: the screen doesn't show them either.
    .not("drafts.ebay_listing_id", "is", null).is("drafts.sold_at", null);
  return error ? (tableMissing(error) ? 0 : null) : count ?? 0;
}

/** A live listing as the scan reads it (only what the rules need). */
interface LiveRow {
  id: string;
  custom_sku: string | null;
  title: string | null;
  brand: string | null;
  size: string | null;
  thumbnail_url: string | null;
  suggested_price: number | string | null;
  ebay_listing_id: string;
  aspects: unknown;
  category_id: string | null;
  category_path: string | null;
  no_tag: string | null;
}

export interface Found { row: LiveRow; problems: FixKind[] }

export function cleanItemOf(r: Pick<LiveRow, "title" | "brand" | "size" | "aspects" | "category_id" | "category_path" | "no_tag">): CleanItem {
  const aspects: Aspects = { ...(sanitizeStoredSpecifics({ aspects: r.aspects })?.aspects ?? {}) };
  const has = (n: string) => Object.keys(aspects).some((k) => k.toLowerCase() === n);
  if (r.brand && !has("brand")) aspects.Brand = [r.brand];
  if (r.size && !has("size")) aspects.Size = [r.size];
  return { title: r.title ?? "", categoryId: r.category_id, categoryPath: r.category_path, aspects, noTag: r.no_tag === "true" };
}

/** Every live item with something to fix, worst kind first, then the most valuable. */
export async function scanLive(db: SupabaseClient, userId: string): Promise<{ found: Found[]; liveIds: Set<string>; error: string | null }> {
  const { data, error } = await selectAllRows<LiveRow>(() => db.from("drafts")
    .select("id, custom_sku, title, brand, size, thumbnail_url, suggested_price, ebay_listing_id, aspects:item_specifics->aspects, category_id:item_specifics->>categoryId, category_path:item_specifics->>categoryPath, no_tag:item_specifics->>noTag")
    .eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null).is("lot_parent_id", null), { maxRows: 10_000 });
  if (error) return { found: [], liveIds: new Set(), error: error.message };
  const found = data.map((row) => ({ row, problems: findProblems(cleanItemOf(row)) })).filter((x) => x.problems.length > 0);
  const price = (x: Found) => Number(x.row.suggested_price) || 0;
  found.sort((a, b) => KIND_ORDER.indexOf(a.problems[0]) - KIND_ORDER.indexOf(b.problems[0]) || price(b) - price(a));
  return { found, liveIds: new Set(data.map((r) => r.id)), error: null };
}

export async function loadFixes(db: SupabaseClient, userId: string): Promise<{ rows: FixRow[]; missing: boolean; error: string | null }> {
  const { data, error } = await selectAllRows<FixRow>(() => db.from("listing_fixes").select("*").eq("user_id", userId), { orderBy: "draft_id", maxRows: 10_000 });
  return { rows: data, missing: tableMissing(error), error: error?.message ?? null };
}

// -------------------------------------------------------------- the screen --

export interface CleanupCard {
  id: string;
  listingId: string;
  kind: FixKind;
  sure: boolean;
  title: string;
  sku: string | null;
  thumbnail: string | null;
  tagPhoto: string | null;
  price: number | null;
  lines: Array<{ field: string; from: string; to: string }>;
  notes: string[];
  error: string | null;
  canUndo: boolean;
  /** Brand / size can be corrected by typing. */
  brand: string | null;
  size: string | null;
}
export interface CleanupView {
  available: true;
  /** Found on live listings, not read yet. */
  toCheck: { total: number; withPhotos: number; byKind: Partial<Record<FixKind, number>> } | null;
  working: { reading: number; sending: number; undoing: number };
  /** When a pause ends (AI limit reached), or null. */
  pausedUntil: string | null;
  pauseReason: string | null;
  ready: CleanupCard[];
  look: CleanupCard[];
  failed: CleanupCard[];
  done: CleanupCard[];
  skipped: CleanupCard[];
  /** The photos showed no readable tag: left alone, not asked about again. */
  nothing: CleanupCard[];
}

const card = (r: FixRow, now: number): CleanupCard => ({
  id: r.draft_id, listingId: r.listing_id, kind: r.kind ?? "brand", sure: r.sure, title: r.title ?? "", sku: r.sku, thumbnail: r.thumbnail, tagPhoto: r.tag_photo,
  price: Number(r.price) > 0 ? Number(r.price) : null,
  lines: r.fix && r.before ? fixLines(r.fix, r.undo ?? r.before) : [],
  notes: r.notes ?? [], error: r.error,
  canUndo: r.status === "done" && !!r.undo && !!r.done_at && now - Date.parse(r.done_at) < UNDO_DAYS * 86_400_000,
  brand: r.fix?.set?.Brand?.[0] ?? null, size: r.fix?.set?.Size?.[0] ?? null,
});

/** `scan` is null on a quick progress check. Sold and ended items drop out. */
export function cleanupView(rows: FixRow[], scan: { found: Found[]; liveIds: Set<string> } | null, now = Date.now()): CleanupView {
  const live = scan ? rows.filter((r) => scan.liveIds.has(r.draft_id)) : rows;
  const by = (...s: FixStatus[]) => live.filter((r) => s.includes(r.status));
  const order = (a: FixRow, b: FixRow) => KIND_ORDER.indexOf(a.kind ?? "noSize") - KIND_ORDER.indexOf(b.kind ?? "noSize") || Number(b.sure) - Number(a.sure) || (Number(b.price) || 0) - (Number(a.price) || 0);
  const cards = (...s: FixStatus[]) => by(...s).sort(order).map((r) => card(r, now));
  const known = new Set(rows.map((r) => r.draft_id));
  const fresh = scan?.found.filter((f) => !known.has(f.row.id)) ?? [];
  const byKind: Partial<Record<FixKind, number>> = {};
  for (const f of fresh) byKind[f.problems[0]] = (byKind[f.problems[0]] ?? 0) + 1;
  const reading = by("to_read", "reading");
  const paused = reading.length > 0 && reading.every((r) => Date.parse(r.run_after) > now + 60_000) ? reading[0] : null;
  return {
    available: true,
    toCheck: scan ? { total: fresh.length, withPhotos: fresh.filter((f) => needsPhotos(f.problems, f.row.title ?? "")).length, byKind } : null,
    working: { reading: reading.length, sending: by("queued", "sending").length, undoing: by("undo_queued", "undoing").length },
    pausedUntil: paused?.run_after ?? null,
    pauseReason: paused?.error ?? null,
    ready: cards("ready"), look: cards("look"), failed: cards("failed"), skipped: cards("skipped"), nothing: cards("nothing"),
    done: by("done").sort((a, b) => Date.parse(b.done_at ?? "") - Date.parse(a.done_at ?? "")).map((r) => card(r, now)),
  };
}

/** New rows for the first `limit` items that were never looked at. */
export function newRows(userId: string, found: Found[], known: Set<string>, limit: number): Array<Partial<FixRow>> {
  return found.filter((f) => !known.has(f.row.id)).slice(0, limit).map((f) => ({
    user_id: userId, draft_id: f.row.id, listing_id: String(f.row.ebay_listing_id), status: "to_read", kind: f.problems[0],
    title: f.row.title, sku: f.row.custom_sku, thumbnail: f.row.thumbnail_url, price: Number(f.row.suggested_price) || null,
  }));
}
