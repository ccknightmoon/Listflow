import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { cleanEventText, isRepeat, logAppEvent, recentEvents } from "@/lib/app-events";

export const runtime = "nodejs";

// POST /api/errors {code, message, detail?}
// The browser reports crashes and failed actions here (src/lib/report-error.ts),
// so they show in Settings -> App health even without Sentry. Signed-in only,
// own rows only (RLS), at most 30 a request window, repeats within 10 min dropped.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { code?: unknown; message?: unknown; detail?: unknown; level?: unknown } | null;
  if (!body || typeof body.message !== "string" || !body.message.trim()) return NextResponse.json({ error: "message required" }, { status: 400 });
  const code = typeof body.code === "string" && /^[a-z0-9_.-]{1,60}$/i.test(body.code) ? `client.${body.code}` : "client.error";
  const level = body.level === "warning" ? "warning" : "error";
  const recent = await recentEvents(auth.supabase, auth.user.id, 30);
  if (!recent.available) return NextResponse.json({ logged: false, reason: "log not set up" });
  const now = Date.now();
  if (isRepeat(recent.events, { code, message: body.message }, now)) return NextResponse.json({ logged: false, reason: "repeat" });
  const lastMinute = recent.events.filter((e) => e.source === "client" && now - Date.parse(e.created_at) < 60_000).length;
  if (lastMinute >= 10) return NextResponse.json({ logged: false, reason: "too many" }, { status: 429 });
  const detail = body.detail && typeof body.detail === "object" ? (body.detail as Record<string, unknown>) : null;
  const ok = await logAppEvent(auth.supabase, auth.user.id, { source: "client", level, code, message: cleanEventText(body.message), detail });
  return NextResponse.json({ logged: ok });
}
