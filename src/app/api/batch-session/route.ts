import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { SESSION_MAX_AGE_MS, sessionCard, type SessionCard } from "@/lib/batch-session";

export const runtime = "nodejs";

// No work lost (Dec 2026): the seller's latest unfinished batch, as the
// batch page last saved it (migration 058). The page compares it with the
// phone's own copy and opens the newer one -- on any device.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (req.nextUrl.searchParams.get("list") === "1") return listSessions(auth.supabase, auth.user.id);
  const since = new Date(Date.now() - SESSION_MAX_AGE_MS).toISOString();
  const { data, error } = await auth.supabase
    .from("batch_sessions")
    .select("id, state, saved_at, heartbeat_at, updated_at")
    .eq("user_id", auth.user.id)
    .is("closed_at", null)
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // Table not created yet (migration 058): behave as "nothing saved".
  if (error) return NextResponse.json({ session: null, available: !/batch_sessions|does not exist|schema cache/i.test(error.message) });
  if (!data) return NextResponse.json({ session: null, available: true });
  return NextResponse.json({
    available: true,
    session: { id: data.id, state: data.state, savedAt: data.saved_at, heartbeatAt: data.heartbeat_at, updatedAt: data.updated_at },
  });
}

// GET /api/batch-session?list=1 -> every unfinished in-app batch of the last
// few days as a small card (the Batches list), newest first. Only the parts
// of each saved copy the card needs are read, not the whole copy.
async function listSessions(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string) {
  const since = new Date(Date.now() - SESSION_MAX_AGE_MS).toISOString();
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
