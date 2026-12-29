import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { SESSION_MAX_AGE_MS, sessionCard, type SessionCard } from "@/lib/batch-session";
import { batchToOffer, type PhoneBatchCheck } from "@/lib/finished-batches";
import { settleFinishedBatches } from "@/lib/finished-batches-server";
import { UUID_RE } from "@/lib/jobs/server";

export const runtime = "nodejs";

// No work lost (Dec 2026): the seller's latest unfinished batch, as the
// batch page last saved it (migration 058). The page compares it with the
// phone's own copy and opens the newer one -- on any device.
//
// Finished batches never come back (Dec 23): what's on eBay is checked first,
// finished ones are closed, and one set aside by a newer batch waits on
// Batches. ?phone=<id>: also says where the batch this phone holds stands.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (req.nextUrl.searchParams.get("list") === "1") return listSessions(auth.supabase, auth.user.id);
  const since = new Date(Date.now() - SESSION_MAX_AGE_MS).toISOString();
  const { open, done, error } = await settleFinishedBatches(auth.supabase, auth.user.id, since);
  // Table not created yet (migration 058): behave as "nothing saved".
  if (error) return NextResponse.json({ session: null, available: !/batch_sessions|does not exist|schema cache/i.test(error) });
  const { data: newest } = await auth.supabase.from("batch_sessions").select("created_at").eq("user_id", auth.user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const offer = batchToOffer(open, (newest as { created_at: string } | null)?.created_at ?? null, done);
  const { data } = offer
    ? await auth.supabase.from("batch_sessions").select("id, state, saved_at, heartbeat_at, updated_at").eq("id", offer.id).eq("user_id", auth.user.id).is("closed_at", null).maybeSingle()
    : { data: null };
  const phoneId = req.nextUrl.searchParams.get("phone");
  const phone = phoneId && UUID_RE.test(phoneId) ? { phone: await checkPhoneBatch(auth.supabase, auth.user.id, phoneId, done) } : {};
  if (!data) return NextResponse.json({ session: null, available: true, ...phone });
  return NextResponse.json({
    available: true,
    ...phone,
    session: { id: data.id, state: data.state, savedAt: data.saved_at, heartbeatAt: data.heartbeat_at, updatedAt: data.updated_at },
  });
}

async function checkPhoneBatch(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string, id: string, done: ReadonlySet<string>): Promise<PhoneBatchCheck> {
  const { data, error } = await supabase.from("batch_sessions").select("saved_at, closed_at, takenBy:state->>takenBy").eq("id", id).eq("user_id", userId).maybeSingle();
  // Taken over by the server: the page has its own way to handle that.
  const row = data as { saved_at: string | null; closed_at: string | null; takenBy: string | null } | null;
  if (error || !row || row.takenBy) return { state: "unknown", at: null };
  const ms = (v: string | null) => (v ? Date.parse(v) : null);
  if (row.closed_at) return { state: "closed", at: ms(row.closed_at) };
  return { state: done.has(id) ? "done" : "open", at: ms(row.saved_at) };
}

// GET /api/batch-session?list=1 -> every unfinished in-app batch of the last
// few days as a small card (the Batches list), newest first. Only the parts
// of each saved copy the card needs are read, not the whole copy.
async function listSessions(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string) {
  const since = new Date(Date.now() - SESSION_MAX_AGE_MS).toISOString();
  await settleFinishedBatches(supabase, userId, since);
  const { data, error } = await supabase
    .from("batch_sessions")
    .select("id, step, created_at, updated_at, closed_at, groups:state->groups, results:state->results, draftIds:state->draftIds, listedUrls:state->listedUrls, handedOff:state->handedOff, serverBatchId:state->>serverBatchId, photos:state->photos, cover:state->>cover, closed:state->closed")
    .eq("user_id", userId)
    .gte("updated_at", since)
    .order("created_at", { ascending: false })
    .limit(80);
  if (error) return NextResponse.json({ sessions: [], available: !/batch_sessions|does not exist|schema cache/i.test(error.message) });
  type Row = { id: string; step: string | null; created_at: string; updated_at: string; groups: number[][] | null; results: unknown[] | null; draftIds: Record<number, string> | null; listedUrls: Record<number, string> | null; handedOff: number[] | null; serverBatchId: string | null; photos: { url?: string }[] | null; cover: string | null; closed: boolean | null; closed_at: string | null };
  // Open batches, and closed ones that kept their item list (Dec 16: a
  // finished batch used to vanish from Batches). Closed with nothing kept =
  // taken off the list, or closed before Dec 16.
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => !r.closed_at || r.closed === true).slice(0, 40);
  const ids = [...new Set(rows.flatMap((r) => Object.values(r.draftIds ?? {}).filter((x): x is string => typeof x === "string")))];
  const draftDone = new Map<string, boolean>();
  let known = true;
  for (let i = 0; i < ids.length && known; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data: ds, error: dErr } = await supabase.from("drafts").select("id, ebay_listing_id, ebay_scheduled_for, lot_parent_id").in("id", chunk);
    if (dErr) { known = false; break; }
    const found = new Set<string>();
    for (const d of (ds ?? []) as { id: string; ebay_listing_id: string | null; ebay_scheduled_for: string | null; lot_parent_id: string | null }[]) {
      found.add(d.id);
      draftDone.set(d.id, !!(d.ebay_listing_id || d.ebay_scheduled_for || d.lot_parent_id));
    }
    for (const id of chunk) if (!found.has(id)) draftDone.set(id, true); // deleted: nothing left to do
  }
  if (!known) draftDone.clear();
  const sessions: SessionCard[] = rows.map((r) =>
    sessionCard(r, { groups: r.groups ?? [], results: r.results ?? [], draftIds: r.draftIds ?? {}, listedUrls: r.listedUrls ?? {}, handedOff: r.handedOff ?? [], serverBatchId: r.serverBatchId, photos: r.photos ?? [], cover: r.cover, closed: !!r.closed_at }, draftDone)
  );
  return NextResponse.json({ available: true, sessions });
}
