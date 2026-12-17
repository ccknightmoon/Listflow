import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { cardFromRow, DEFAULT_CARD, parseCardBody } from "@/lib/thank-you-card";

export const runtime = "nodejs";

// Settings → Shipping → "Thank-you card" (app_settings.thank_you_card,
// migration 078). No row / null = the recommended card.
//   GET -> { available, settings, saved }
//   PUT settings -> { ok, settings }
const pendingColumn = (e: { message?: string; code?: string }) => /thank_you_card/.test(e.message ?? "") || e.code === "PGRST204" || e.code === "42703";

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { data, error } = await auth.supabase.from("app_settings").select("thank_you_card").eq("user_id", auth.user.id).maybeSingle();
  if (error) return NextResponse.json({ available: !pendingColumn(error), settings: DEFAULT_CARD, saved: false });
  const raw = (data as { thank_you_card?: unknown } | null)?.thank_you_card;
  return NextResponse.json({ available: true, settings: cardFromRow(raw), saved: raw != null });
}

export async function PUT(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const parsed = parseCardBody(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, thank_you_card: parsed.value }, { onConflict: "user_id" });
  if (error) {
    const pending = pendingColumn(error);
    return NextResponse.json({ error: pending ? "This needs a one-time database update (migration 078)." : "Couldn't save. Try again.", needsMigration: pending }, { status: pending ? 409 : 500 });
  }
  return NextResponse.json({ ok: true, settings: parsed.value });
}
