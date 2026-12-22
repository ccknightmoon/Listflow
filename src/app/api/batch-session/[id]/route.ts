import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { SESSION_MAX_BYTES, keepKnownUrls, slimClosedState } from "@/lib/batch-session";
import { UUID_RE } from "@/lib/jobs/server";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** The server took this batch over (its page went quiet): which queue batch, and which photos it has. */
function takenOver(state: unknown): { takenBy?: string; takenIds?: string[] } {
  const s = (state ?? {}) as { takenBy?: unknown; takenIds?: unknown };
  return typeof s.takenBy === "string" ? { takenBy: s.takenBy, takenIds: Array.isArray(s.takenIds) ? (s.takenIds as string[]) : [] } : {};
}

// GET -> one unfinished batch's saved copy (opening it from the Batches list).
export async function GET(_req: NextRequest, { params }: Params) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const { data, error } = await auth.supabase
    .from("batch_sessions")
    .select("id, state, saved_at, heartbeat_at, updated_at, closed_at")
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (error) return NextResponse.json({ session: null, error: error.message }, { status: 500 });
  if (!data || data.closed_at) return NextResponse.json({ session: null, ...takenOver(data?.state) });
  return NextResponse.json({ session: { id: data.id, state: data.state, savedAt: data.saved_at, heartbeatAt: data.heartbeat_at, updatedAt: data.updated_at } });
}

// PUT { state?, doneKeys?, step?, itemCount?, savedAt? }
//   With state: saves the batch copy (and says the page is alive).
//   Without state: heartbeat only (and doneKeys / step if sent).
// Never reopens a closed batch.
export async function PUT(req: NextRequest, { params }: Params) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const raw = await req.text();
  if (raw.length > SESSION_MAX_BYTES) return NextResponse.json({ error: "Batch copy too large." }, { status: 413 });
  let body: { state?: unknown; doneKeys?: unknown; step?: unknown; itemCount?: unknown; savedAt?: unknown };
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const now = new Date().toISOString();
  const doneKeys = Array.isArray(body.doneKeys) ? body.doneKeys.filter((k): k is string => typeof k === "string" && /^\d{1,6}$/.test(k)).slice(0, 2000) : undefined;
  const patch: Record<string, unknown> = { heartbeat_at: now, updated_at: now };
  if (doneKeys) patch.done_keys = doneKeys;
  const hasState = body.state && typeof body.state === "object" && !Array.isArray(body.state);
  if (typeof body.step === "string") patch.step = body.step.slice(0, 20);
  let filled: Record<string, string> = {};
  if (hasState) {
    // Photos the stored copy already has upload links for keep them (and the
    // phone is told, so it skips uploading them again).
    const state = body.state as { photos?: unknown };
    const incoming = Array.isArray(state.photos) ? state.photos : [];
    if (incoming.some((p) => p && typeof p === "object" && !(p as { url?: unknown }).url)) {
      const { data: prev } = await auth.supabase
        .from("batch_sessions")
        .select("photos:state->photos")
        .eq("id", id)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      const stored = (prev as { photos?: unknown } | null)?.photos;
      if (Array.isArray(stored)) {
        const kept = keepKnownUrls(incoming, stored);
        filled = kept.filled;
        if (Object.keys(filled).length) body.state = { ...(body.state as object), photos: kept.photos };
      }
    }
    patch.state = body.state;
    if (typeof body.itemCount === "number" && Number.isFinite(body.itemCount)) patch.item_count = Math.max(0, Math.floor(body.itemCount));
    if (typeof body.savedAt === "number" && Number.isFinite(body.savedAt)) patch.saved_at = new Date(body.savedAt).toISOString();
  }

  // Update first (the usual case); create on the first save only.
  const { data: updated, error: uErr } = await auth.supabase
    .from("batch_sessions")
    .update(patch)
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .is("closed_at", null)
    .select("id");
  if (uErr) return NextResponse.json({ error: uErr.message }, { status: 500 });
  if (updated?.length) return NextResponse.json(Object.keys(filled).length ? { ok: true, filled } : { ok: true });
  const { data: closed } = await auth.supabase.from("batch_sessions").select("state").eq("id", id).eq("user_id", auth.user.id).not("closed_at", "is", null).maybeSingle();
  if (closed) return NextResponse.json({ ok: false, ...takenOver(closed.state) });
  if (!hasState) return NextResponse.json({ ok: false, missing: true });

  const { error: iErr } = await auth.supabase
    .from("batch_sessions")
    .insert([{ id, user_id: auth.user.id, ...patch, created_at: now }]);
  // 23505: it exists but is closed (or was just created by a parallel save) -- never reopen.
  if (iErr && iErr.code !== "23505") return NextResponse.json({ error: iErr.message }, { status: 500 });
  return NextResponse.json({ ok: !iErr });
}

// Closes the batch: it is never offered to continue again, and waiting
// backstops stand down. A slim copy (which drafts it made, which are listed,
// its cover) stays so the finished batch is still on Batches → Completed and
// opens to its items (Dec 16). ?hide=1 (the X on Batches) keeps nothing.
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const now = new Date().toISOString();
  let state: Record<string, unknown> = {};
  if (new URL(req.url).searchParams.get("hide") !== "1") {
    const { data: prev } = await auth.supabase
      .from("batch_sessions")
      .select("state")
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .is("closed_at", null)
      .maybeSingle();
    const st = (prev?.state ?? null) as { groups?: unknown; draftIds?: unknown; listedUrls?: unknown; photos?: Array<{ url?: unknown }> } | null;
    if (st) state = slimClosedState({ ...st, cover: Array.isArray(st.photos) ? st.photos[0]?.url : undefined });
  }
  const { error } = await auth.supabase
    .from("batch_sessions")
    .update({ closed_at: now, updated_at: now, state })
    .eq("id", id)
    .eq("user_id", auth.user.id)
    .is("closed_at", null);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
