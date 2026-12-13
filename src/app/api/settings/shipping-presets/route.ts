import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { parsePresetsBody, presetsFromRow, PRESETS_DEFAULT } from "@/lib/shipping-presets";
import { presetsWithLearning } from "@/lib/shipping-presets-server";

export const runtime = "nodejs";

// Settings → "Shipping presets" (app_settings.shipping_presets, migration
// 051). No row / missing column = the built-in defaults, ON.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  // ?learned=1 (listing screens): weights moved to what the seller types lately.
  if (req.nextUrl.searchParams.get("learned") === "1") {
    const { settings, learned } = await presetsWithLearning(auth.supabase, auth.user.id);
    return NextResponse.json({ available: true, settings, learned });
  }
  const { data, error } = await auth.supabase.from("app_settings").select("shipping_presets").eq("user_id", auth.user.id).maybeSingle();
  if (error) return NextResponse.json({ available: false, settings: PRESETS_DEFAULT });
  return NextResponse.json({ available: true, settings: presetsFromRow((data as { shipping_presets?: unknown } | null)?.shipping_presets) });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const parsed = parsePresetsBody(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, shipping_presets: parsed.value }, { onConflict: "user_id" });
  if (error) {
    const pending = /shipping_presets/.test(error.message ?? "") || error.code === "PGRST204" || error.code === "42703";
    return NextResponse.json({ error: pending ? "This needs a one-time database update (migration 052)." : "Couldn't save.", needsMigration: pending }, { status: pending ? 409 : 500 });
  }
  return NextResponse.json({ ok: true, settings: presetsFromRow(parsed.value) });
}
