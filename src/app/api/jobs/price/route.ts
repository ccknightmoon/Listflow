import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { isValidEbayItemId } from "@/lib/ebay-inventory";
import { jobStore, kickWorkerAfterResponse, queueAvailable, QUEUE_UNAVAILABLE, UUID_RE } from "@/lib/jobs/server";
import { serviceDb } from "@/lib/jobs/supabase-store";
import { MIN_PRICE } from "@/lib/price-floor";
import type { NewJob } from "@/lib/jobs/types";

export const runtime = "nodejs";

/** Biggest price run accepted at once (Sel's store: ~1,200 live listings). */
const MAX_PRICE_ITEMS = 3000;
/** A listing lowered by a price run this recently is skipped by a new run. */
const RECENT_MS = 24 * 3600_000;

// Bulk price change on the server (Dec 2026): one "price" job per listing,
// so the run finishes with the phone locked or the app closed. The worker
// re-checks every item's minimum, cost and Best Offer floor before eBay.
// Skips listings with a price job still running, or one that already
// changed their price in the last 24 hours (a rerun after closing the app
// doesn't cut the same items twice).
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!(await queueAvailable())) return NextResponse.json(QUEUE_UNAVAILABLE);
  const userId = auth.user.id;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected. Authorize your account first.", connect: true }, { status: 400 });

  let body: { items?: unknown; keepAboveOfferFloor?: unknown; undo?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!Array.isArray(body.items) || body.items.length === 0) return NextResponse.json({ error: "No items." }, { status: 400 });
  if (body.items.length > MAX_PRICE_ITEMS) return NextResponse.json({ error: `Up to ${MAX_PRICE_ITEMS.toLocaleString("en-US")} listings at a time.` }, { status: 400 });
  const keepAboveOfferFloor = body.keepAboveOfferFloor === true;
  // "Undo last price change" (no work lost, Dec 2026: now on the server too):
  // puts back prices a run just changed, so the 24-hour rule doesn't apply --
  // only a change still in progress is skipped.
  const undo = body.undo === true;

  const seen = new Set<string>();
  const items: Array<{ listingId: string; to: number; from: number | null; draftId: string | null; minPrice: number | null; title: string; thumbnail: string | null }> = [];
  let invalid = 0;
  for (const raw of body.items as Array<Record<string, unknown>>) {
    const listingId = String(raw?.listingId ?? "");
    const to = Number(raw?.to);
    if (!isValidEbayItemId(listingId) || !Number.isFinite(to) || Math.round(to * 100) < Math.round(MIN_PRICE * 100) || seen.has(listingId)) {
      invalid++;
      continue;
    }
    seen.add(listingId);
    const from = Number(raw?.from);
    const min = Number(raw?.minPrice);
    items.push({
      listingId,
      to: Math.round(to * 100) / 100,
      from: Number.isFinite(from) ? from : null,
      draftId: typeof raw?.draftId === "string" && UUID_RE.test(raw.draftId) ? raw.draftId : null,
      minPrice: raw?.minPrice != null && Number.isFinite(min) ? min : null,
      title: typeof raw?.title === "string" ? raw.title.slice(0, 200) : "",
      thumbnail: typeof raw?.thumbnail === "string" ? raw.thumbnail.slice(0, 1000) : null,
    });
  }

  // Already being changed, or changed by a price run in the last 24 hours.
  const db = serviceDb();
  const since = new Date(Date.now() - RECENT_MS).toISOString();
  const busy = new Set<string>();
  for (let i = 0; i < items.length; i += 300) {
    const keys = items.slice(i, i + 300).map((it) => it.listingId);
    const { data, error } = await db
      .from("listing_jobs")
      .select("item_key, status, finished_at, updated_at")
      .eq("user_id", userId)
      .eq("kind", "price")
      .in("item_key", keys)
      .in("status", undo ? ["queued", "running"] : ["queued", "running", "done"])
      .gte("updated_at", since);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const r of data ?? []) busy.add(r.item_key as string);
  }
  const todo = items.filter((it) => !busy.has(it.listingId));
  const batchId = randomUUID();
  const jobs: NewJob[] = todo.map((it) => ({
    user_id: userId,
    batch_id: batchId,
    item_key: it.listingId,
    kind: "price",
    input: { ...it, keepAboveOfferFloor },
    max_attempts: 4,
  }));
  const store = jobStore();
  try {
    for (let i = 0; i < jobs.length; i += 500) await store.enqueue(jobs.slice(i, i + 500));
  } catch (e) {
    // Migration 057 not applied yet: the 'price' kind is refused. Nothing was
    // queued (the first chunk fails), so the app runs the change itself.
    const err = e as { code?: string; message?: string };
    if (err?.code === "23514" || /listing_jobs_kind_check/.test(err?.message ?? "")) return NextResponse.json({ available: false, message: "Background price changes need database migration 057." });
    return NextResponse.json({ error: err?.message || "Couldn't start the price change." }, { status: 500 });
  }
  if (jobs.length) kickWorkerAfterResponse(req.nextUrl.origin);
  return NextResponse.json({
    available: true,
    batchId: jobs.length ? batchId : null,
    queued: jobs.length,
    skipped: busy.size,
    skippedIds: [...busy],
    invalid,
  });
}
