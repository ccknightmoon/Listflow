// Buyers -> Reviews (server): reads the seller's reviews from eBay, joins
// each with its item in Listflow, and works out which need a reply. Used by
// the Reviews page, the Home count and the hourly alert. Run inside
// ebayContext for that seller. Read-only on eBay.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { EBAY_FEEDBACK_SCOPE, hasScope } from "@/lib/ebay-oauth";
import { fetchReviews, type ReceivedFeedback } from "@/lib/ebay-feedback";
import { parseReviewsDone, reviewCard, type ItemRow, type ReviewCardData } from "@/lib/review-replies";

const TTL_MS = 3 * 60_000;
const cache = new Map<string, { at: number; list: ReceivedFeedback[] }>();

/** Newest reviews first; shared for 3 minutes per seller on a warm server. Failures aren't kept. */
export async function loadReviews(conn: EbayConnectionContext, opts: { fresh?: boolean; now?: number; fetch?: typeof fetchReviews } = {}): Promise<ReceivedFeedback[]> {
  const now = opts.now ?? Date.now();
  const hit = cache.get(conn.userId);
  if (!opts.fresh && hit && now - hit.at < TTL_MS) return hit.list;
  const list = await (opts.fetch ?? fetchReviews)(conn.ebayUserId ?? null, hasScope(conn.grantedScopes, EBAY_FEEDBACK_SCOPE));
  for (const [k, v] of cache) if (now - v.at >= TTL_MS) cache.delete(k);
  cache.set(conn.userId, { at: now, list });
  return list;
}

export function forgetReviews(userId: string) {
  cache.delete(userId);
}

const ITEM_COLUMNS = "ebay_listing_id, title, item_type, size, material, thumbnail_url, item_specifics";

async function readSpeedRaw(db: SupabaseClient, userId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  if (error) return null;
  const raw = (data as { speed_settings?: unknown } | null)?.speed_settings;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

export async function reviewCards(db: SupabaseClient, userId: string, list: ReceivedFeedback[], now = Date.now()): Promise<ReviewCardData[]> {
  const ids = [...new Set(list.map((f) => f.listingId).filter((x): x is string => !!x))];
  const [rows, raw] = await Promise.all([
    ids.length ? db.from("drafts").select(ITEM_COLUMNS).eq("user_id", userId).in("ebay_listing_id", ids) : Promise.resolve({ data: [] }),
    readSpeedRaw(db, userId),
  ]);
  const byId = new Map(((rows.data ?? []) as ItemRow[]).map((r) => [String(r.ebay_listing_id), r]));
  const done = new Set(parseReviewsDone(raw));
  return list.map((f) => reviewCard(f, f.listingId ? byId.get(f.listingId) ?? null : null, done, now));
}

/** Reviews waiting for the seller's reply (null when eBay couldn't be read). */
export async function reviewsToAnswer(db: SupabaseClient, conn: EbayConnectionContext, now = Date.now()): Promise<ReviewCardData[] | null> {
  try {
    return (await reviewCards(db, conn.userId, await loadReviews(conn, { now }), now)).filter((c) => c.needsReply);
  } catch (e) {
    console.error("reviews: eBay read failed:", (e as Error).message);
    return null;
  }
}

/** "No reply needed" on (done) or off (undo). Everything else in speed_settings stays. */
export async function markReviewDone(db: SupabaseClient, userId: string, feedbackId: string, done: boolean): Promise<boolean> {
  const raw = await readSpeedRaw(db, userId);
  if (!raw) return false;
  const list = parseReviewsDone(raw).filter((x) => x !== feedbackId);
  if (done) list.push(feedbackId);
  const { error } = await db.from("app_settings").upsert({ user_id: userId, speed_settings: { ...raw, reviewsDone: list.slice(-300) } }, { onConflict: "user_id" });
  return !error;
}
