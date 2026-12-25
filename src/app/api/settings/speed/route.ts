import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { parseSpeedSettings, speedPatch } from "@/lib/speed-settings";
import { recordCardPosition, type CardPosition } from "@/lib/sku-markers";
import { bulkFloorLive } from "@/lib/bulk-floor";
import { recordGroupFeedback } from "@/lib/split-check";

export const runtime = "nodejs";

// Speed plan settings (migration 054, app_settings.speed_settings jsonb).
//   GET                          -> { available, settings } (defaults when the column/row is missing)
//   PATCH {skuCardMode, autoStart, floorPercent, autoListReady, defaultCosts}
//   POST  {cardPosition: "first"|"last"} -> one more batch for the learned SKU-card habit
//   POST  {groupFeedback: {kind, outcome: "fine"|"fixed"}} -> one answer on a flagged grouping spot
async function readRaw(auth: { supabase: import("@supabase/supabase-js").SupabaseClient; user: { id: string } }) {
  const { data, error } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", auth.user.id).maybeSingle();
  return { error, raw: (data as { speed_settings?: unknown } | null)?.speed_settings ?? null };
}

function saveError(error: { code?: string } | null) {
  const pending = error?.code === "PGRST204" || error?.code === "42703";
  return NextResponse.json({ error: pending ? "This needs a one-time database update (migration 054)." : "Couldn't save.", needsMigration: pending }, { status: pending ? 409 : 500 });
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { error, raw } = await readRaw(auth as never);
  // autoListLive: the server switch (AUTO_LIST_ENABLED=1) that must ALSO be on for auto-listing.
  // Settings hides a switch whose server side is off (bulkFloorLive the same).
  return NextResponse.json({ available: !error, settings: parseSpeedSettings(error ? null : raw), autoListLive: process.env.AUTO_LIST_ENABLED === "1", bulkFloorLive: bulkFloorLive() });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const parsed = speedPatch(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { error: rErr, raw } = await readRaw(auth as never);
  if (rErr) return saveError(rErr);
  const current = parseSpeedSettings(raw);
  // Keep keys the server writes on its own (feedbackSkip, pausedBeforeVacation):
  // rebuilding only from the parsed settings used to wipe them on every save.
  const extra = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const next: Record<string, unknown> = { ...extra, ...current, ...parsed.values };
  // Vacation starting: remember whether automations were already paused, so
  // the return day puts them back the way the seller had them.
  if (typeof parsed.values.vacationUntil === "string" && !current.vacationUntil) next.pausedBeforeVacation = current.automationsPaused;
  if (parsed.values.vacationUntil === null) delete next.pausedBeforeVacation;
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, speed_settings: next }, { onConflict: "user_id" });
  if (error) return saveError(error);
  return NextResponse.json({ ok: true, settings: parseSpeedSettings(next) });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { cardPosition?: unknown; groupFeedback?: { kind?: unknown; outcome?: unknown } } | null;
  if (b?.groupFeedback && typeof b.groupFeedback === "object") {
    const { error: gErr, raw: gRaw } = await readRaw(auth as never);
    if (gErr) return NextResponse.json({ ok: false });
    const extra = gRaw && typeof gRaw === "object" && !Array.isArray(gRaw) ? (gRaw as Record<string, unknown>) : {};
    const groupLearn = recordGroupFeedback(extra.groupLearn, b.groupFeedback.kind, b.groupFeedback.outcome);
    const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, speed_settings: { ...extra, ...parseSpeedSettings(gRaw), groupLearn } }, { onConflict: "user_id" });
    return NextResponse.json({ ok: !error, groupLearn });
  }
  const pos = b?.cardPosition;
  if (pos !== "first" && pos !== "last") return NextResponse.json({ error: "cardPosition must be first or last" }, { status: 400 });
  const { error: rErr, raw } = await readRaw(auth as never);
  if (rErr) return NextResponse.json({ ok: false }); // not set up yet: learning just waits
  const current = parseSpeedSettings(raw);
  const stats = recordCardPosition(current.skuCardStats, { position: pos as CardPosition, reason: "structure" });
  const extra = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, speed_settings: { ...extra, ...current, skuCardStats: stats } }, { onConflict: "user_id" });
  return NextResponse.json({ ok: !error, skuCardStats: stats });
}
