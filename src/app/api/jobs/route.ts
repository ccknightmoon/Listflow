import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { queueAvailable, QUEUE_UNAVAILABLE, UUID_RE } from "@/lib/jobs/server";
import { markNeedsWork, summarizeBatches, type DraftState, type JobRowLite } from "@/lib/jobs/summary";
import { withDraftNow, type DraftNow } from "@/lib/jobs/draft-now";
import type { SupabaseClient } from "@supabase/supabase-js";

type DraftLite = DraftNow & { id: string; ebay_listing_id: string | null; ebay_scheduled_for: string | null; lot_parent_id?: string | null };

/** The batch's drafts as they are now (RLS: the seller's own). null = couldn't read them. */
async function readDrafts(supabase: SupabaseClient, ids: string[]): Promise<Map<string, DraftLite> | null> {
  const out = new Map<string, DraftLite>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await supabase
      .from("drafts")
      .select("id, title, suggested_price, best_offer_floor, thumbnail_url, ebay_listing_id, ebay_scheduled_for, lot_parent_id")
      .in("id", unique.slice(i, i + 200));
    if (error) return null;
    for (const d of (data ?? []) as DraftLite[]) out.set(d.id, d);
  }
  return out;
}

/** Listed, scheduled, part of a lot or deleted = nothing left to do for it. */
function draftStates(ids: string[], drafts: Map<string, DraftLite> | null): Map<string, DraftState> {
  const out = new Map<string, DraftState>();
  if (!drafts) return out; // unknown: every draft counts as still to list
  for (const id of ids) {
    const d = drafts.get(id);
    out.set(id, !d || d.ebay_listing_id || d.ebay_scheduled_for || d.lot_parent_id ? "done" : "open");
  }
  return out;
}

export const runtime = "nodejs";

// Progress for the tray and /batches. Reads with the seller's own client,
// so RLS limits it to their own jobs.
//   GET /api/jobs            -> recent batches (last 7 days) with progress
//   GET /api/jobs?batchId=…  -> every job in that batch
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!(await queueAvailable())) return NextResponse.json({ ...QUEUE_UNAVAILABLE, batches: [] });

  const batchId = req.nextUrl.searchParams.get("batchId");
  if (batchId) {
    if (!UUID_RE.test(batchId)) return NextResponse.json({ error: "Invalid batchId" }, { status: 400 });
    const { data, error } = await auth.supabase
      .from("listing_jobs")
      .select("id, batch_id, item_key, kind, status, attempts, max_attempts, result, draft_id, error, created_at, updated_at, finished_at, run_after")
      .eq("batch_id", batchId)
      // Analysis backstops the page hasn't needed (no work lost, Dec 2026) stay out of sight.
      .is("input->backstop", null)
      // Items joined into another on Check photos (their draft is in the bin).
      .is("result->joined", null)
      .order("item_key")
      .limit(2000);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const rows = (data ?? []) as (JobRowLite & { result?: Record<string, unknown> | null })[];
    // The job keeps the thumbnail it had when it finished; after listing, the
    // app's own photo copies are cleaned up (storage plan) and the draft
    // points at eBay's pictures instead. Show the draft's current one. Same for
    // the title, price and floor: an edit is saved on the draft (Dec 24).
    const ids = rows.map((r) => r.draft_id).filter((x): x is string => !!x);
    const drafts = ids.length ? await readDrafts(auth.supabase, ids) : new Map<string, DraftLite>();
    const jobs = rows.map((r) => {
      const d = r.draft_id ? drafts?.get(r.draft_id) : undefined;
      return d && r.result && r.kind === "analyze" ? { ...r, result: withDraftNow(r.result, d) } : r;
    });
    return NextResponse.json({ available: true, jobs, batches: markNeedsWork(summarizeBatches(rows), rows, draftStates(ids, drafts)) });
  }

  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data, error } = await auth.supabase
    .from("listing_jobs")
    .select("batch_id, kind, status, created_at, updated_at, draft_id")
    .gte("created_at", since)
    .is("input->backstop", null)
      // Items joined into another on Check photos (their draft is in the bin).
      .is("result->joined", null)
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = (data ?? []) as JobRowLite[];
  const ids = rows.filter((r) => r.kind === "analyze" && r.status === "done" && r.draft_id).map((r) => r.draft_id as string);
  const drafts = ids.length ? await readDrafts(auth.supabase, ids) : new Map<string, DraftLite>();
  return NextResponse.json({ available: true, batches: markNeedsWork(summarizeBatches(rows), rows, draftStates(ids, drafts)) });
}
