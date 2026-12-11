import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { detectStorePlan } from "@/lib/store-plan-server";

export const runtime = "nodejs";

// GET: the Store plan eBay reports (read-only) next to the one the seller
// picked as a fallback. eBay's answer wins when it has one.
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { data: st } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", auth.user.id).maybeSingle();
  const picked = parseSpeedSettings((st as { speed_settings?: unknown } | null)?.speed_settings ?? null).storePlan;
  const connection = await requireEbayConnection(auth);
  const detected = connection ? await detectStorePlan(auth.supabase, auth.user.id, connection, { refresh: new URL(req.url).searchParams.get("refresh") === "1" }) : null;
  return NextResponse.json({ detected, picked, plan: detected ?? picked, connected: !!connection }, { headers: { "Cache-Control": "no-store" } });
}
