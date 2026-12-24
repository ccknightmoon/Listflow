// Database side of finished-batches.ts: reads the seller's open batches, asks
// what their drafts are now, and closes the finished ones for good.
import type { SupabaseClient } from "@supabase/supabase-js";
import { HEARTBEAT_STALE_MS, slimClosedState } from "@/lib/batch-session";
import { allItemsDone, itemDrafts, photosAlreadyListed, PHOTO_MATCH_QUIET_MS, type HandedJob, type OpenBatch } from "@/lib/finished-batches";

const OPEN_COLS = "id, created_at, updated_at, saved_at, heartbeat_at, step, groups:state->groups, draftIds:state->draftIds, handedOff:state->handedOff, serverBatchId:state->>serverBatchId, partialPick:state->partialPick";
const LISTED_LOOKBACK_MS = 30 * 86400_000;

/** Drafts the server made for these batches' handed-off items. Throws when it can't read. */
async function handedJobs(db: SupabaseClient, userId: string, batchIds: string[]): Promise<HandedJob[]> {
  if (!batchIds.length) return [];
  const { data, error } = await db.from("listing_jobs").select("batch_id, item_key, draft_id").eq("user_id", userId).eq("kind", "analyze").eq("status", "done").in("batch_id", batchIds).limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as HandedJob[];
}

/** Of these drafts, the ones still to list. Deleted ones aren't. Throws when it can't read. */
async function stillOpen(db: SupabaseClient, userId: string, ids: string[]): Promise<Set<string>> {
  const open = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("drafts").select("id, ebay_listing_id, ebay_scheduled_for, lot_parent_id, sold_at").eq("user_id", userId).in("id", ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const d of (data ?? []) as Array<Record<string, unknown>>) {
      if (!d.ebay_listing_id && !d.ebay_scheduled_for && !d.lot_parent_id && !d.sold_at) open.add(String(d.id));
    }
  }
  return open;
}

const hashOf = (p: unknown) => (typeof (p as { hash?: unknown } | null)?.hash === "string" ? (p as { hash: string }).hash : null);

/** Fingerprints of photos in closed batches whose items are all listed. */
async function listedPhotoHashes(db: SupabaseClient, userId: string, now: number): Promise<string[]> {
  const { data, error } = await db.from("batch_sessions").select("id, draftIds:state->draftIds, hashes:state->hashes").eq("user_id", userId).not("closed_at", "is", null).gte("updated_at", new Date(now - LISTED_LOOKBACK_MS).toISOString()).order("updated_at", { ascending: false }).limit(60);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as Array<{ draftIds: Record<string, string> | null; hashes: string[] | null }>).filter((r) => Array.isArray(r.hashes) && r.hashes.length > 0);
  const idsOf = (r: { draftIds: Record<string, string> | null }) => Object.values(r.draftIds ?? {}).filter((x) => typeof x === "string" && x);
  const open = await stillOpen(db, userId, [...new Set(rows.flatMap(idsOf))]);
  return rows.filter((r) => idsOf(r).length > 0 && idsOf(r).every((id) => !open.has(id))).flatMap((r) => r.hashes!);
}

/** What a closed batch keeps, with the server-made drafts filled in and its photos' fingerprints. */
export async function closedState(db: SupabaseClient, userId: string, state: Record<string, unknown>): Promise<Record<string, unknown>> {
  const photos = Array.isArray(state.photos) ? state.photos : [];
  const serverBatchId = typeof state.serverBatchId === "string" ? state.serverBatchId : null;
  const handed = Array.isArray(state.handedOff) && state.handedOff.length > 0;
  const jobs = serverBatchId && handed ? await handedJobs(db, userId, [serverBatchId]).catch(() => []) : [];
  const draftIds = itemDrafts({ groups: state.groups, draftIds: state.draftIds, handedOff: state.handedOff, serverBatchId }, jobs);
  const slim = slimClosedState({ ...state, draftIds, cover: (photos[0] as { url?: unknown } | undefined)?.url });
  const hashes = [...new Set(photos.map(hashOf).filter((h): h is string => !!h))].slice(0, 1000);
  if (!Object.keys(slim).length) return slim;
  return { ...slim, ...(hashes.length ? { hashes } : {}) };
}

export interface SettledBatches {
  open: OpenBatch[];
  /** Finished ones among `open`: closed here, or about to be (their page may still be on screen). */
  done: Set<string>;
}

/** Reads the seller's open batches, and closes those that are really finished. Never throws. */
export async function settleFinishedBatches(db: SupabaseClient, userId: string, since: string, now = Date.now()): Promise<SettledBatches & { error?: string }> {
  const { data, error } = await db.from("batch_sessions").select(OPEN_COLS).eq("user_id", userId).is("closed_at", null).gte("updated_at", since).order("created_at", { ascending: false }).limit(40);
  if (error) return { open: [], done: new Set(), error: error.message };
  const open = (data ?? []) as unknown as OpenBatch[];
  const done = new Set<string>();
  try {
    const jobs = await handedJobs(db, userId, [...new Set(open.filter((b) => b.serverBatchId && Array.isArray(b.handedOff) && b.handedOff.length).map((b) => b.serverBatchId!))]);
    const drafts = new Map(open.map((b) => [b.id, itemDrafts(b, jobs)]));
    const toList = await stillOpen(db, userId, [...new Set([...drafts.values()].flatMap((d) => Object.values(d)))]);
    for (const b of open) if (allItemsDone(b.groups, drafts.get(b.id)!, toList)) done.add(b.id);

    const quiet = (b: OpenBatch, ms: number) => now - Date.parse(b.heartbeat_at ?? b.updated_at) > ms;
    const unsorted = open.filter((b) => !(Array.isArray(b.groups) && b.groups.length) && !b.partialPick && quiet(b, PHOTO_MATCH_QUIET_MS));
    if (unsorted.length) {
      const listed = await listedPhotoHashes(db, userId, now);
      if (listed.length) {
        for (const b of unsorted) {
          const { data: row } = await db.from("batch_sessions").select("photos:state->photos").eq("id", b.id).eq("user_id", userId).maybeSingle();
          const photos = (row as { photos?: unknown } | null)?.photos;
          if (Array.isArray(photos) && photosAlreadyListed(photos.map(hashOf), listed)) done.add(b.id);
        }
      }
    }

    for (const b of open) {
      if (!done.has(b.id) || !quiet(b, HEARTBEAT_STALE_MS)) continue;
      const { data: row } = await db.from("batch_sessions").select("state").eq("id", b.id).eq("user_id", userId).maybeSingle();
      const at = new Date(now).toISOString();
      const state = await closedState(db, userId, ((row as { state?: Record<string, unknown> } | null)?.state ?? {}));
      // Only if nothing was saved to it since it was read.
      await db.from("batch_sessions").update({ closed_at: at, updated_at: at, state }).eq("id", b.id).eq("user_id", userId).eq("updated_at", b.updated_at).is("closed_at", null);
    }
  } catch {
    // Couldn't check: what's proven so far counts, the rest is offered as before.
  }
  return { open, done };
}
