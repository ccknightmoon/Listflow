import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { tradingItemCall } from "@/lib/trading-publish";
import { getLiveItem } from "@/lib/ebay-item";
import { applyBulkFloors, previewBulkFloors } from "@/lib/bulk-floor-server";
import { bulkFloorLive } from "@/lib/bulk-floor";
import { parseSpeedSettings } from "@/lib/speed-settings";

export const runtime = "nodejs";
export const maxDuration = 60;

// Speed plan P1-6: one-time "add a floor to live listings missing one".
//   GET  -> preview (Listflow's own rows only; nothing sent to eBay)
//   POST {ids, confirm: true} -> up to 25 at a time; needs BULK_FLOOR_ENABLED=1
async function speedOf(auth: { supabase: import("@supabase/supabase-js").SupabaseClient; user: { id: string } }) {
  const { data } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", auth.user.id).maybeSingle();
  return parseSpeedSettings((data as { speed_settings?: unknown } | null)?.speed_settings ?? null);
}
async function floorPct(auth: { supabase: import("@supabase/supabase-js").SupabaseClient; user: { id: string } }) {
  return (await speedOf(auth)).floorPercent;
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const pct = await floorPct(auth as never).catch(() => 80);
  const plan = await previewBulkFloors(auth.supabase, auth.user.id, pct);
  return NextResponse.json({ pct, live: bulkFloorLive(), count: plan.items.length, skipped: plan.skipped, items: plan.items.slice(0, 500) });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!bulkFloorLive()) return NextResponse.json({ error: "Bulk floors are switched off on the server (BULK_FLOOR_ENABLED).", locked: true }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { ids?: unknown; confirm?: unknown } | null;
  if (body?.confirm !== true) return NextResponse.json({ error: "Confirm first." }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true });
  const sp = await speedOf(auth as never).catch(() => null);
  if (sp?.automationsPaused) return NextResponse.json({ error: "Automations are paused (Settings → Listing speed).", locked: true }, { status: 409 });
  const pct = sp?.floorPercent ?? 80;
  // Live price first (the row can be stale), and stop starting new items after
  // 35 s so the call ends well inside Vercel's 60 s; the rest come back in `rest`.
  const livePrice = async (listingId: string) => {
    const it = await getLiveItem(listingId);
    if ("error" in it) return null;
    return { price: it.price, active: /^active$/i.test(it.status) && it.quantity - it.quantitySold > 0 };
  };
  const r = await ebayContext.run(connection, () => applyBulkFloors(body.ids, body.confirm, { db: auth.supabase, userId: auth.user!.id, pct, call: tradingItemCall, gapMs: 500, livePrice, budgetMs: 35_000 }));
  return NextResponse.json(r, { status: r.rateLimited ? 429 : 200 });
}
