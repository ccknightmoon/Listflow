import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { MAX_ANALYSIS_PHOTOS } from "@/lib/photo-plan";
import type { NewJob } from "@/lib/jobs/types";
import { isUsersPhotoUrl, jobStore, kickWorkerAfterResponse, queueAvailable, QUEUE_UNAVAILABLE, UUID_RE } from "@/lib/jobs/server";
import { serviceDb } from "@/lib/jobs/supabase-store";
import { BACKSTOP_FIRST_CHECK_MS } from "@/lib/batch-session";

export const runtime = "nodejs";

const MAX_ITEMS = 300;
const MAX_BATCH_PHOTOS = 600;

// Hands work to the background queue. Two shapes:
//   { batchId, items: [{ key, photoUrls }] }  -- grouping already done on the phone
//   { batchId, group: { photoUrls } }         -- the server groups (AI), then analyzes
// Re-sending the same batchId + key never makes a second job.
//
// No work lost (Dec 2026): { batchId, items, backstop: { sessionId } } queues
// items as BACKSTOPS while the page analyses them itself: they wait while
// the page is alive and finish on the server only if it goes quiet (see
// backstopDecision). Sending the same items again WITHOUT backstop (the
// hand-off when the app is hidden, or a recovered batch) turns the waiting
// backstops into normal jobs that start now.
// { batchId, group: {}, backstop } waits the same way for a batch whose photos
// are all uploaded but not sorted into items yet (groupBackstopDecision).
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const gated = await planGate(auth.user.id, "bulk");
  if (gated) return gated;
  if (!(await queueAvailable())) return NextResponse.json(QUEUE_UNAVAILABLE);
  const userId = auth.user.id;

  let body: { batchId?: unknown; items?: unknown; group?: unknown; backstop?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const batchId = typeof body.batchId === "string" && UUID_RE.test(body.batchId) ? body.batchId : null;
  if (!batchId) return NextResponse.json({ error: "batchId must be a UUID." }, { status: 400 });

  const bs = body.backstop as { sessionId?: unknown } | undefined;
  const backstop = bs && typeof bs === "object" && typeof bs.sessionId === "string" && UUID_RE.test(bs.sessionId) ? { sessionId: bs.sessionId } : null;
  const jobs: NewJob[] = [];
  if (Array.isArray(body.items)) {
    if (body.items.length === 0 || body.items.length > MAX_ITEMS) {
      return NextResponse.json({ error: `Send 1–${MAX_ITEMS} items.` }, { status: 400 });
    }
    for (const it of body.items as { key?: unknown; photoUrls?: unknown; sku?: unknown; skuCards?: unknown; skuPhoto?: unknown }[]) {
      const key = typeof it?.key === "string" || typeof it?.key === "number" ? String(it.key).slice(0, 64) : "";
      const urls = Array.isArray(it?.photoUrls) ? it.photoUrls.filter((u) => isUsersPhotoUrl(u, userId)).slice(0, MAX_ANALYSIS_PHOTOS) : [];
      if (!key || urls.length === 0) return NextResponse.json({ error: "Each item needs a key and at least one uploaded photo." }, { status: 400 });
      // Speed plan: the SKU read from the item's card travels with it.
      const sku = typeof it?.sku === "string" && /^[A-Za-z0-9]{1,50}$/.test(it.sku) ? it.sku : undefined;
      jobs.push({
        user_id: userId, batch_id: batchId, item_key: key, kind: "analyze",
        input: { photoUrls: urls, ...(sku ? { sku } : {}), ...(it?.skuCards === true ? { skuCards: true } : {}), ...(isUsersPhotoUrl(it?.skuPhoto, userId) ? { skuPhoto: it.skuPhoto } : {}), ...(backstop ? { backstop } : {}) },
        ...(backstop ? { run_after: new Date(Date.now() + BACKSTOP_FIRST_CHECK_MS).toISOString() } : {}),
      });
    }
  } else if (body.group && typeof body.group === "object" && backstop) {
    // The photos come from the batch's server copy at the moment it's taken
    // over (deps.takeOverBatch), so photos added later are never left out.
    jobs.push({
      user_id: userId, batch_id: batchId, item_key: "batch", kind: "group", input: { photoUrls: [], backstop },
      run_after: new Date(Date.now() + BACKSTOP_FIRST_CHECK_MS).toISOString(),
    });
  } else if (body.group && typeof body.group === "object") {
    const g = body.group as { photoUrls?: unknown; cards?: unknown; times?: unknown };
    const raw = g.photoUrls;
    const urls = Array.isArray(raw) ? raw.filter((u) => isUsersPhotoUrl(u, userId)) : [];
    if (urls.length === 0 || urls.length > MAX_BATCH_PHOTOS) {
      return NextResponse.json({ error: `Send 1–${MAX_BATCH_PHOTOS} uploaded photos.` }, { status: 400 });
    }
    // SKU cards (Dec 12): the server reads them with the screen's rules. Shot
    // times only count when there's one per photo (some may be unknown).
    const cards = g.cards === true;
    const times = cards && Array.isArray(g.times) && g.times.length === urls.length && Array.isArray(raw) && raw.length === urls.length
      ? g.times.map((t) => (typeof t === "number" && Number.isFinite(t) ? t : null))
      : null;
    jobs.push({ user_id: userId, batch_id: batchId, item_key: "batch", kind: "group", input: { photoUrls: urls, ...(cards ? { cards: true } : {}), ...(times ? { times } : {}) } });
  } else {
    return NextResponse.json({ error: "Send items or group." }, { status: 400 });
  }

  try {
    const { inserted } = await jobStore().enqueue(jobs);
    let promoted = 0;
    // One waiting sort job per batch: if it already stood down (the page sorted
    // the photos, then the seller added more), it waits again.
    if (backstop && inserted === 0 && jobs[0]?.kind === "group") await rearmGroupBackstop(userId, batchId, jobs[0]);
    if (!backstop && inserted < jobs.length && jobs[0]?.kind === "analyze") promoted = await promoteBackstops(userId, batchId, jobs);
    kickWorkerAfterResponse(req.nextUrl.origin);
    return NextResponse.json({ available: true, batchId, inserted, promoted, sent: jobs.length });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

async function rearmGroupBackstop(userId: string, batchId: string, job: NewJob): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await serviceDb()
    .from("listing_jobs")
    // created_at too: how long it may wait counts from now.
    .update({ status: "queued", input: job.input, run_after: job.run_after, attempts: 0, result: null, error: null, finished_at: null, created_at: now, updated_at: now })
    .eq("user_id", userId)
    .eq("batch_id", batchId)
    .eq("kind", "group")
    .eq("item_key", "batch")
    .eq("status", "done")
    .not("input->backstop", "is", null);
  if (error) throw new Error(error.message);
}

/** Waiting backstops for these items become normal jobs that start now. */
async function promoteBackstops(userId: string, batchId: string, jobs: NewJob[]): Promise<number> {
  const db = serviceDb();
  const keys = jobs.map((j) => j.item_key);
  const { data } = await db
    .from("listing_jobs")
    .select("id, item_key")
    .eq("user_id", userId)
    .eq("batch_id", batchId)
    .eq("kind", "analyze")
    .eq("status", "queued")
    .in("item_key", keys)
    .not("input->backstop", "is", null);
  const byKey = new Map(jobs.map((j) => [j.item_key, j]));
  const now = new Date().toISOString();
  let n = 0;
  for (const row of data ?? []) {
    const j = byKey.get(row.item_key as string);
    if (!j) continue;
    const { error } = await db
      .from("listing_jobs")
      .update({ input: j.input, run_after: now, attempts: 0, updated_at: now })
      .eq("id", row.id as string)
      .eq("user_id", userId)
      .eq("status", "queued");
    if (!error) n++;
  }
  return n;
}
