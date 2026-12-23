import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { smartRelistLive } from "@/lib/smart-relist-server";
import { v3FromRow, v3PatchToColumns, V3_COLUMNS } from "@/lib/v3-settings";

export const runtime = "nodejs";

const COLS = Object.values(V3_COLUMNS).join(", ");

// release/v3 settings (migration 053): auto photo fix, AI history, smart
// relisting, weekly summary. Missing columns = defaults
// (everything off except photo fix for new uploads).
// smartRelistLive: the server switch; Settings hides the card while it is off.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { data, error } = await auth.supabase.from("app_settings").select(COLS).eq("user_id", auth.user.id).maybeSingle();
  return NextResponse.json({ available: !error, settings: v3FromRow(error ? null : (data as Record<string, unknown> | null)), smartRelistLive: smartRelistLive() });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const parsed = v3PatchToColumns(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  // weekly_summary keeps the server's lastSentAt.
  if (parsed.values.weekly_summary) {
    const { data: cur } = await auth.supabase.from("app_settings").select("weekly_summary").eq("user_id", auth.user.id).maybeSingle();
    const last = (cur as { weekly_summary?: { lastSentAt?: string } } | null)?.weekly_summary?.lastSentAt;
    if (last) parsed.values.weekly_summary = { ...(parsed.values.weekly_summary as object), lastSentAt: last };
  }
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, ...parsed.values }, { onConflict: "user_id" });
  if (error) {
    const pending = error.code === "PGRST204" || error.code === "42703";
    return NextResponse.json({ error: pending ? "This needs a one-time database update (migration 053)." : "Couldn't save.", needsMigration: pending }, { status: pending ? 409 : 500 });
  }
  const { data } = await auth.supabase.from("app_settings").select(COLS).eq("user_id", auth.user.id).maybeSingle();
  return NextResponse.json({ ok: true, settings: v3FromRow(data as Record<string, unknown> | null) });
}
