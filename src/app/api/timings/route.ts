import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { parseClientTimings } from "@/lib/timing-report";
import { logSessionSummary, logStepTiming } from "@/lib/step-timing";
import { parseSessionSummary } from "@/lib/session-metrics";

export const runtime = "nodejs";

// POST /api/timings {entries:[{step:"upload", ms, ok}]}
// Durations only the browser can measure (photo upload straight to storage),
// for Settings → App health averages. Signed-in, own rows only (RLS), at
// most 50 entries per call, folded into one row per call.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = await req.json().catch(() => null);
  // Speed plan Phase 0: one listing session's totals ({session: {...}}).
  if (body && typeof body === "object" && "session" in body) {
    const s = parseSessionSummary((body as { session: unknown }).session);
    if (!s) return NextResponse.json({ error: "bad session" }, { status: 400 });
    return NextResponse.json({ logged: (await logSessionSummary(auth.supabase, auth.user.id, s)) ? 1 : 0 });
  }
  const parsed = parseClientTimings(body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  let logged = 0;
  for (const g of parsed.groups) {
    if (await logStepTiming(auth.supabase, auth.user.id, g.step, g.avgMs, { ok: g.failed === 0, count: g.count, failed: g.failed, maxMs: g.maxMs, ...(g.corrected ? { avgTaps: g.avgTaps, corrected: g.corrected, itemsCorrected: g.itemsCorrected } : {}) }, "client")) logged++;
  }
  return NextResponse.json({ logged });
}
