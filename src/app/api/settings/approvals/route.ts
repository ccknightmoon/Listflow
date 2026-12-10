import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { approvalPatch, parseApprovalModes } from "@/lib/approvals";

export const runtime = "nodejs";

// Ask first / Automatic per automation (speed_settings.approval). Missing = ask.
//   GET -> { modes }    PATCH {all: "ask"|"auto"} or {price_drops: "auto", ...}
async function read(auth: { supabase: import("@supabase/supabase-js").SupabaseClient; user: { id: string } }) {
  const { data, error } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", auth.user.id).maybeSingle();
  const raw = (data as { speed_settings?: unknown } | null)?.speed_settings;
  return { error, raw: (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown> };
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { raw } = await read(auth as never);
  return NextResponse.json({ modes: parseApprovalModes(raw.approval) });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { error: rErr, raw } = await read(auth as never);
  if (rErr) return NextResponse.json({ error: "Couldn't read your settings." }, { status: 500 });
  const parsed = approvalPatch(parseApprovalModes(raw.approval), await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, speed_settings: { ...raw, approval: parsed.values } }, { onConflict: "user_id" });
  if (error) return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
  return NextResponse.json({ ok: true, modes: parsed.values });
}
