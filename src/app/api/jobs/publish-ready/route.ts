import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import type { NewJob } from "@/lib/jobs/types";
import { jobStore, kickWorkerAfterResponse, queueAvailable, QUEUE_UNAVAILABLE, UUID_RE } from "@/lib/jobs/server";
import { AUTO_LIST_DELAY_MS, parseSpeedSettings } from "@/lib/speed-settings";
import { autoListLive } from "@/lib/jobs/processors";
import { scheduleAtForPublish } from "@/lib/schedule-time";
import { inSkuOrder, stampInOrder, staggeredTimes } from "@/lib/sku-order";

export const runtime = "nodejs";

// "List all Ready" on the server: one publish job per Ready draft in the
// batch (or per given draft id). Publishing then finishes with the app
// closed. Never lists a draft twice: one publish job per draft per batch,
// and the publish code itself skips drafts that already have a listing.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!(await queueAvailable())) return NextResponse.json(QUEUE_UNAVAILABLE);
  const userId = auth.user.id;

  let body: { batchId?: unknown; draftIds?: unknown; auto?: unknown; scheduleAt?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const batchId = typeof body.batchId === "string" && UUID_RE.test(body.batchId) ? body.batchId : null;
  if (!batchId) return NextResponse.json({ error: "batchId must be a UUID." }, { status: 400 });
  // Scheduled listing: eBay puts these live at this time (checked again at publish).
  // Lenient (same as at publish): a long "List all" sends items one by one,
  // so the picked time can get close before the last ones arrive. Too close
  // or past = list now; only a time beyond eBay's 3 weeks is refused.
  const schedule = scheduleAtForPublish(body.scheduleAt);
  if ("error" in schedule) return NextResponse.json({ error: schedule.error }, { status: 400 });
  const scheduleAt = schedule.iso;

  let draftIds: string[];
  if (Array.isArray(body.draftIds)) {
    draftIds = body.draftIds.filter((d): d is string => typeof d === "string" && UUID_RE.test(d)).slice(0, 300);
  } else {
    const { data, error } = await auth.supabase
      .from("listing_jobs")
      .select("draft_id, result")
      .eq("batch_id", batchId)
      .eq("kind", "analyze")
      .eq("status", "done")
      .not("draft_id", "is", null);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    draftIds = (data ?? []).filter((j) => (j.result as { ready?: boolean } | null)?.ready).map((j) => j.draft_id as string);
  }
  if (draftIds.length === 0) return NextResponse.json({ available: true, inserted: 0, sent: 0 });

  // Only this seller's drafts that aren't on eBay yet.
  const { data: drafts, error: dErr } = await auth.supabase
    .from("drafts")
    .select("id, title, custom_sku")
    .in("id", draftIds)
    .eq("user_id", userId)
    .is("ebay_listing_id", null)
    .is("lot_parent_id", null);
  if (dErr) return NextResponse.json({ error: dErr.message }, { status: 500 });

  // Speed plan: {auto: true} = auto-list after the 10-minute Undo window
  // (Settings switch + AUTO_LIST_ENABLED=1; the worker re-checks both, the
  // draft being unedited, and eBay's own check before publishing).
  const auto = body.auto === true;
  if (auto) {
    const { data: st } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
    const sp = parseSpeedSettings((st as { speed_settings?: unknown } | null)?.speed_settings ?? null);
    if (!sp.autoListReady || sp.automationsPaused || !autoListLive()) return NextResponse.json({ error: "Auto-list is off.", off: true }, { status: 409 });
  }
  const { data: stamps } = auto ? await auth.supabase.from("drafts").select("id, updated_at").in("id", (drafts ?? []).map((d) => d.id as string)).eq("user_id", userId) : { data: [] as Array<{ id: string; updated_at: string }> };
  const stampOf = new Map((stamps ?? []).map((r) => [r.id as string, r.updated_at as string]));
  const runAfter = new Date(Date.now() + AUTO_LIST_DELAY_MS).toISOString();
  // Lowest SKU first (no SKU last): the queue takes them in this order, and
  // a scheduled batch starts one minute apart in this order, so the eBay
  // store reads in shelf order (Sel, Dec 15).
  const list = drafts ?? [];
  const ordered = inSkuOrder(list.map((_, i) => i), (i) => list[i].custom_sku as string | null).map((i) => list[i]);
  const times = scheduleAt ? staggeredTimes(scheduleAt, ordered.length) : [];
  const jobs: NewJob[] = stampInOrder(ordered.map((d, k) => ({
    user_id: userId,
    batch_id: batchId,
    item_key: auto ? `auto-${d.id as string}` : (d.id as string),
    kind: "publish",
    input: auto ? { draftId: d.id, title: d.title ?? "", auto: true, draftUpdatedAt: stampOf.get(d.id as string) ?? null } : { draftId: d.id, title: d.title ?? "", ...(scheduleAt ? { scheduleAt: times[k] } : {}) },
    ...(auto ? { run_after: runAfter } : {}),
  })));
  try {
    const { inserted } = await jobStore().enqueue(jobs);
    kickWorkerAfterResponse(req.nextUrl.origin);
    return NextResponse.json({ available: true, inserted, sent: jobs.length });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
