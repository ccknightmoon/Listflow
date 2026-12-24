import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { SESSION_MAX_AGE_MS, sessionCard } from "@/lib/batch-session";
import { settleFinishedBatches } from "@/lib/finished-batches-server";
import { buildBatchRows, type RowDraft, type RowJob, type RowSession } from "@/lib/batch-rows";

export const runtime = "nodejs";

// GET /api/batches/overview -> the Batches list, every number from what the
// drafts are now (src/lib/batch-rows.ts). One request for the whole list.
const DAYS = 14;

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const sinceJobs = new Date(Date.now() - DAYS * 86400_000).toISOString();
  const sinceSessions = new Date(Date.now() - Math.max(SESSION_MAX_AGE_MS, DAYS * 86400_000)).toISOString();

  // Batches whose items are all on eBay by now are closed first.
  await settleFinishedBatches(auth.supabase, userId, sinceSessions);

  const [jobsRes, sessRes] = await Promise.all([
    auth.supabase
      .from("listing_jobs")
      .select("batch_id, kind, status, created_at, draft_id, input_draft:input->>draftId")
      .eq("user_id", userId)
      .gte("created_at", sinceJobs)
      .is("input->backstop", null)
      .is("result->joined", null)
      .order("created_at", { ascending: false })
      .limit(5000),
    auth.supabase
      .from("batch_sessions")
      .select("id, step, created_at, updated_at, closed_at, groups:state->groups, results:state->results, draftIds:state->draftIds, listedUrls:state->listedUrls, handedOff:state->handedOff, serverBatchId:state->>serverBatchId, photos:state->photos, cover:state->>cover, closed:state->closed")
      .eq("user_id", userId)
      .gte("updated_at", sinceSessions)
      .order("created_at", { ascending: false })
      .limit(80),
  ]);
  if (jobsRes.error) return NextResponse.json({ error: "Couldn't load your batches right now." }, { status: 500 });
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
    const { data, error } = await auth.supabase
      .from("drafts")
      .select("id, custom_sku, thumbnail_url, ebay_listing_id, ebay_scheduled_for, lot_parent_id, mixed:item_specifics->mixedPhotos, rereading:item_specifics->rereading")
      .eq("user_id", userId)
      .in("id", ids.slice(i, i + 200));
    // Never guess: a failed read would count every listed item as deleted.
    if (error) return NextResponse.json({ error: "Couldn't load your batches right now." }, { status: 500 });
    for (const d of (data ?? []) as Array<{ id: string; custom_sku: string | null; thumbnail_url: string | null; ebay_listing_id: string | null; ebay_scheduled_for: string | null; lot_parent_id: string | null; mixed: unknown; rereading: unknown }>) {
      drafts.set(d.id, {
        id: d.id, sku: d.custom_sku, listed: !!d.ebay_listing_id, scheduled: !!d.ebay_scheduled_for, lot: !!d.lot_parent_id,
        held: d.mixed === true || d.rereading === true, thumbnail: d.thumbnail_url,
      });
    }
  }
  return NextResponse.json({ rows: buildBatchRows(jobs, drafts, sessions) }, { headers: { "Cache-Control": "no-store" } });
}
