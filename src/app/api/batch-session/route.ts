import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { SESSION_MAX_AGE_MS } from "@/lib/batch-session";

export const runtime = "nodejs";

// No work lost (Dec 2026): the seller's latest unfinished batch, as the
// batch page last saved it (migration 058). The page compares it with the
// phone's own copy and opens the newer one -- on any device.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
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
