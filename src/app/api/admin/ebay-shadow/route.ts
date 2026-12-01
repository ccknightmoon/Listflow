import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { isAdmin } from "@/lib/ebay-modern/parity";
import { summarizeShadow, SHADOW_PREFIX } from "@/lib/ebay-modern/shadow-status";
import { READ_CALLS, apiModeSummary, type TradingCallName } from "@/lib/ebay-modern/mode";
import { missingModernScopes } from "@/lib/ebay-oauth";

export const runtime = "nodejs";

// GET /api/admin/ebay-shadow[?days=7] — READ-ONLY (Listflow's own log, no eBay
// call): how the new eBay API compared with the old one, per call, for the
// signed-in admin's own account (ebay.shadow.* rows in app_events, written in
// EBAY_API_MODE=shadow/auto). Each call says whether it's ready to flip to
// modern and what to do next. Used by the post-push runbook in NOTES.md.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!isAdmin(auth.user.id)) return NextResponse.json({ error: "Admins only (ADMIN_USER_IDS)." }, { status: 403 });
  const days = Math.min(30, Math.max(1, parseInt(req.nextUrl.searchParams.get("days") ?? "7", 10) || 7));
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await auth.supabase
    .from("app_events")
    .select("created_at, code, detail")
    .eq("user_id", auth.user.id)
    .like("code", `${SHADOW_PREFIX}%`)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .range(0, 1999);
  if (error) return NextResponse.json({ error: "Couldn't read the log (migration 050?)." }, { status: 500 });
  const byCall: Partial<Record<TradingCallName, Array<{ created_at: string; detail: Record<string, unknown> | null }>>> = {};
  for (const r of data ?? []) {
    const call = String(r.code).slice(SHADOW_PREFIX.length) as TradingCallName;
    if (!(READ_CALLS as readonly string[]).includes(call)) continue;
    (byCall[call] ??= []).push({ created_at: r.created_at as string, detail: (r.detail as Record<string, unknown> | null) ?? null });
  }
  const { data: conn } = await auth.supabase.from("ebay_connections").select("granted_scopes").eq("user_id", auth.user.id).maybeSingle();
  const calls = summarizeShadow(byCall);
  return NextResponse.json(
    {
      days,
      missingModernPermissions: conn ? missingModernScopes((conn as { granted_scopes?: string | null }).granted_scopes ?? null) : null,
      readyToFlip: calls.filter((c) => c.ready && c.mode !== "modern").map((c) => `EBAY_API_MODE_${c.call.toUpperCase()}=modern`),
      calls,
      switches: apiModeSummary().map(({ call, rollout, write }) => ({ call, rollout, write })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
