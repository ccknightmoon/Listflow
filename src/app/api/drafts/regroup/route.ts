import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { kickWorkerAfterResponse, queueAvailable, QUEUE_UNAVAILABLE, UUID_RE, jobStore } from "@/lib/jobs/server";
import { serviceDb } from "@/lib/jobs/supabase-store";
import { trashDrafts } from "@/lib/draft-trash";
import { checkRegroup, loadCheckItems, parseRegroup, RegroupError, specificsAfter, splitKey, SPLIT_COPY_COLUMNS } from "@/lib/regroup-server";
import type { NewJob } from "@/lib/jobs/types";

export const runtime = "nodejs";
export const maxDuration = 60;

// Check photos (Dec 15, 2026).
//   GET  /api/drafts/regroup?batchId=…  -> the batch's items with their photos
//   POST /api/drafts/regroup            -> save a new layout (see regroup-server.ts)
// Save order never loses a photo: new items are made first, then changed
// items are updated, and only then are emptied items moved to the bin (their
// photo list cleared first, so the bin can never delete a photo that moved).

export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const batchId = req.nextUrl.searchParams.get("batchId");
  if (!batchId || !UUID_RE.test(batchId)) return NextResponse.json({ error: "Invalid batchId" }, { status: 400 });
  try {
    return NextResponse.json(await loadCheckItems(auth.supabase, auth.user.id, batchId));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!(await queueAvailable())) return NextResponse.json(QUEUE_UNAVAILABLE, { status: 503 });
  const userId = auth.user.id;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const batchId = typeof body.batchId === "string" && UUID_RE.test(body.batchId) ? body.batchId : null;
  const request = parseRegroup(body);
  if (!batchId || !request) return NextResponse.json({ error: "That save didn't look right. Reload and try again." }, { status: 400 });

  const db = auth.supabase;
  const jobsDb = serviceDb();
  let checked: ReturnType<typeof checkRegroup>;
  let now: Awaited<ReturnType<typeof loadCheckItems>>;
  try {
    now = await loadCheckItems(db, userId, batchId);
    checked = checkRegroup(now, request);
  } catch (e) {
    if (e instanceof RegroupError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  const { plan } = checked;
  const byDraft = new Map(now.items.map((it) => [it.draftId, it]));
  const nowIso = new Date().toISOString();
  const stamp = Date.now().toString(36).slice(-4);
  const done = { created: 0, updated: 0, reread: 0, trashed: 0, confirmed: 0 };

  // Full rows for the drafts we change (specifics) and copy from (splits).
  const needIds = [...new Set([...plan.update.map((u) => u.draftId), ...plan.create.map((c) => c.fromDraftId), ...plan.confirm, ...plan.trash])];
  const rows = new Map<string, Record<string, unknown>>();
  if (needIds.length) {
    const { data, error } = await db.from("drafts").select("*").eq("user_id", userId).in("id", needIds);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const r of data ?? []) rows.set(r.id as string, r as Record<string, unknown>);
  }

  try {
    // 1) Split items: a copy of the source's text with these photos, held
    //    until the AI reads them (rereading), no SKU (each item needs its own).
    const newJobs: NewJob[] = [];
    for (let n = 0; n < plan.create.length; n++) {
      const c = plan.create[n];
      const src = rows.get(c.fromDraftId);
      const from = byDraft.get(c.fromDraftId);
      if (!src || !from) throw new RegroupError("An item to copy from is gone. Reload and try again.", 409);
      const row: Record<string, unknown> = { user_id: userId };
      for (const k of SPLIT_COPY_COLUMNS) if (k in src) row[k] = src[k];
      Object.assign(row, {
        photo_urls: c.photos, thumbnail_url: c.photos[0], item_specifics: specificsAfter(src.item_specifics, true),
        custom_sku: null, ebay_listing_id: null,
      });
      const { data, error } = await db.from("drafts").insert([row]).select("id").single();
      if (error || !data) throw new Error(error?.message || "Couldn't make the new item.");
      done.created++;
      newJobs.push({
        user_id: userId, batch_id: batchId, item_key: splitKey(from.itemKey, n, stamp), kind: "analyze",
        input: { photoUrls: c.photos, skuCards: true, replaceDraftId: data.id as string, skuNote: "New item from Check photos: add its SKU." },
      });
    }

    // Queued right away so a split item is never left without its read.
    if (newJobs.length) await jobStore().enqueue(newJobs);

    // 2) Changed items: new photo list; holds cleared; read again when photos moved in or out.
    for (const u of plan.update) {
      const it = byDraft.get(u.draftId)!;
      const { data, error } = await db
        .from("drafts")
        .update({ photo_urls: u.photos, thumbnail_url: u.photos[0], item_specifics: specificsAfter(rows.get(u.draftId)?.item_specifics, u.reread), updated_at: nowIso })
        .eq("id", u.draftId).eq("user_id", userId).eq("updated_at", it.updatedAt)
        .is("ebay_listing_id", null).is("ebay_scheduled_for", null)
        .select("id");
      if (error) throw new Error(error.message);
      if (!data?.length) throw new RegroupError(`"${it.title}" changed somewhere else while saving. Reload: the items before it were saved.`, 409);
      done.updated++;
      if (u.reread) {
        const { data: job } = await jobsDb.from("listing_jobs").select("input").eq("id", it.jobId).eq("user_id", userId).maybeSingle();
        const input = { ...((job?.input as Record<string, unknown> | null) ?? {}) };
        for (const k of ["checkPhotos", "unsurePhotos", "backstop", "sku"]) delete input[k];
        const { data: queued, error: jErr } = await jobsDb
          .from("listing_jobs")
          .update({ input: { ...input, photoUrls: u.photos, replaceDraftId: u.draftId }, status: "queued", attempts: 0, result: null, error: null, run_after: nowIso, updated_at: nowIso, finished_at: null })
          .eq("id", it.jobId).eq("user_id", userId).eq("status", "done")
          .select("id");
        if (jErr) throw new Error(jErr.message);
        if (queued?.length) done.reread++;
        // Couldn't queue the read: don't leave the item held forever.
        else await db.from("drafts").update({ item_specifics: specificsAfter(rows.get(u.draftId)?.item_specifics, false) }).eq("id", u.draftId).eq("user_id", userId);
      }
    }

    // 3) Items the seller looked at and left as they are: "check the photos" hold cleared.
    const looked = new Set(request.looked);
    for (const id of plan.confirm) {
      const it = byDraft.get(id)!;
      if (!looked.has(id) || !it.flagged || it.locked) continue;
      const { data } = await db
        .from("drafts")
        .update({ item_specifics: specificsAfter(rows.get(id)?.item_specifics, false), updated_at: nowIso })
        .eq("id", id).eq("user_id", userId).eq("updated_at", it.updatedAt).is("ebay_listing_id", null)
        .select("id");
      if (data?.length) done.confirmed++;
    }

    // 4) Joined items: photo list cleared first (the bin never deletes a moved
    //    photo), then moved to the bin; their batch row is hidden.
    if (plan.trash.length) {
      const emptied: string[] = [];
      for (const id of plan.trash) {
        const it = byDraft.get(id)!;
        const { data } = await db
          .from("drafts")
          .update({ photo_urls: [], thumbnail_url: null, updated_at: nowIso })
          .eq("id", id).eq("user_id", userId).eq("updated_at", it.updatedAt)
          .is("ebay_listing_id", null).is("ebay_scheduled_for", null)
          .select("id");
        if (data?.length) emptied.push(id);
      }
      if (emptied.length) {
        const r = await trashDrafts(db, process.env.SUPABASE_SERVICE_ROLE_KEY ? jobsDb : db, userId, emptied, process.env.NEXT_PUBLIC_SUPABASE_URL!);
        done.trashed = r.trashed.length;
        for (const id of emptied) {
          const it = byDraft.get(id)!;
          const { data: job } = await jobsDb.from("listing_jobs").select("result").eq("id", it.jobId).eq("user_id", userId).maybeSingle();
          await jobsDb.from("listing_jobs").update({ result: { ...((job?.result as Record<string, unknown> | null) ?? {}), joined: true }, updated_at: nowIso }).eq("id", it.jobId).eq("user_id", userId);
        }
      }
    }

    if (newJobs.length || done.reread) kickWorkerAfterResponse(req.nextUrl.origin);
  } catch (e) {
    const status = e instanceof RegroupError ? e.status : 500;
    return NextResponse.json({ error: (e as Error).message, partial: done }, { status });
  }
  return NextResponse.json({ ok: true, ...done });
}
