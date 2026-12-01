import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { parseClientTimings } from "@/lib/timing-report";
import { logStepTiming } from "@/lib/step-timing";

export const runtime = "nodejs";

// POST /api/timings {entries:[{step:"upload", ms, ok}]}
// Durations only the browser can measure (photo upload straight to storage),
// for Settings → App health averages. Signed-in, own rows only (RLS), at
// most 50 entries per call, folded into one row per call.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const parsed = parseClientTimings(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  let logged = 0;
  for (const g of parsed.groups) {
    if (await logStepTiming(auth.supabase, auth.user.id, g.step, g.avgMs, { ok: g.failed === 0, count: g.count, failed: g.failed, maxMs: g.maxMs }, "client")) logged++;
  }
  return NextResponse.json({ logged });
}
