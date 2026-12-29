// Loads the Batches list for one seller (shared by GET /api/batches/overview
// and the remove/put-back route, which re-checks rows on the server).
import type { SupabaseClient } from "@supabase/supabase-js";
import { SESSION_MAX_AGE_MS, sessionCard } from "@/lib/batch-session";
import { buildBatchRows, type BatchRow, type RowDraft, type RowJob, type RowSession } from "@/lib/batch-rows";

const DAYS = 14;

export class BatchRowsError extends Error {}

/** Keys the seller took off the list (migration 080). Missing table = none. */
export async function loadHiddenKeys(db: SupabaseClient, userId: string): Promise<Set<string>> {
  const { data, error } = await db.from("batch_hidden").select("key").eq("user_id", userId).limit(2000);
  if (error) return new Set();
  return new Set(((data ?? []) as Array<{ key: string }>).map((r) => r.key));
}

/** How far back phone batches are read (also what settleFinishedBatches checks). */
export function sessionsSince(now = Date.now()): string {
  return new Date(now - Math.max(SESSION_MAX_AGE_MS, DAYS * 86400_000)).toISOString();
}

export async function loadBatchRows(db: SupabaseClient, userId: string): Promise<BatchRow[]> {
  const sinceJobs = new Date(Date.now() - DAYS * 86400_000).toISOString();
  const sinceSessions = sessionsSince();

  const [jobsRes, sessRes] = await Promise.all([
    db
      .from("listing_jobs")
      .select("batch_id, kind, status, created_at, draft_id, input_draft:input->>draftId")
      .eq("user_id", userId)
      .gte("created_at", sinceJobs)
      .is("input->backstop", null)
      .is("result->joined", null)
      .order("created_at", { ascending: false })
      .limit(5000),
    db
      .from("batch_sessions")
      .select("id, step, created_at, updated_at, closed_at, groups:state->groups, results:state->results, draftIds:state->draftIds, listedUrls:state->listedUrls, handedOff:state->handedOff, serverBatchId:state->>serverBatchId, photos:state->photos, cover:state->>cover, closed:state->closed")
      .eq("user_id", userId)
      .gte("updated_at", sinceSessions)
      .order("created_at", { ascending: false })
      .limit(80),
  ]);
  if (jobsRes.error) throw new BatchRowsError("jobs");
  const jobs = (jobsRes.data ?? []) as RowJob[];

  type S = { id: string; step: string | null; created_at: string; updated_at: string; closed_at: string | null; groups: number[][] | null; results: unknown[] | null; draftIds: Record<number, string> | null; listedUrls: Record<number, string> | null; handedOff: number[] | null; serverBatchId: string | null; photos: { url?: string }[] | null; cover: string | null; closed: boolean | null };
  // Open phone batches, and closed ones that kept their item list.
  const sessRows = ((sessRes.error ? [] : sessRes.data ?? []) as unknown as S[]).filter((r) => !r.closed_at || r.closed === true);
  const sessions: RowSession[] = sessRows.map((r) => {
    const card = sessionCard(r, { groups: r.groups ?? [], results: r.results ?? [], draftIds: r.draftIds ?? {}, listedUrls: r.listedUrls ?? {}, handedOff: r.handedOff ?? [], serverBatchId: r.serverBatchId, photos: r.photos ?? [], cover: r.cover, closed: !!r.closed_at }, new Map());
    return {
      id: r.id, createdAt: r.created_at, closed: !!r.closed_at,
      draftIds: [...new Set(Object.values(r.draftIds ?? {}).filter((x): x is string => typeof x === "string" && x.length > 0))],
      serverBatchId: r.serverBatchId, photoCount: card.photoCount, itemCount: card.itemCount,
      handedOff: Array.isArray(r.handedOff) ? r.handedOff.length : 0, line: card.line, cover: card.cover,
    };
  });

  const ids = [...new Set([
    ...jobs.flatMap((j) => [j.draft_id, j.input_draft]).filter((x): x is string => typeof x === "string" && x.length > 0),
    ...sessions.flatMap((s) => s.draftIds),
  ])];
  const drafts = new Map<string, RowDraft>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db
      .from("drafts")
      .select("id, custom_sku, thumbnail_url, ebay_listing_id, ebay_scheduled_for, lot_parent_id, mixed:item_specifics->mixedPhotos, rereading:item_specifics->rereading")
      .eq("user_id", userId)
      .in("id", ids.slice(i, i + 200));
    // Never guess: a failed read would count every listed item as deleted.
    if (error) throw new BatchRowsError("drafts");
    for (const d of (data ?? []) as Array<{ id: string; custom_sku: string | null; thumbnail_url: string | null; ebay_listing_id: string | null; ebay_scheduled_for: string | null; lot_parent_id: string | null; mixed: unknown; rereading: unknown }>) {
      drafts.set(d.id, {
        id: d.id, sku: d.custom_sku, listed: !!d.ebay_listing_id, scheduled: !!d.ebay_scheduled_for, lot: !!d.lot_parent_id,
        held: d.mixed === true || d.rereading === true, thumbnail: d.thumbnail_url,
      });
    }
  }
  return buildBatchRows(jobs, drafts, sessions, await loadHiddenKeys(db, userId));
}
