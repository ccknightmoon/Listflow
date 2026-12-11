import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { presetsFromRow, parsePresetsBody } from "@/lib/shipping-presets";
import { MAX_PACKAGE_OZ } from "@/lib/shipping";
import { weightReport } from "@/lib/shipping-weights";

export const runtime = "nodejs";
export const maxDuration = 60;

async function loadPresets(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase.from("app_settings").select("shipping_presets").eq("user_id", userId).maybeSingle();
  return presetsFromRow((data as { shipping_presets?: unknown } | null)?.shipping_presets);
}

// GET: shipping weights vs real eBay label costs (read-only, from the
// ~6-month sales feed that's already cached).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first." }, { status: 400 });
  const [feed, presets] = await Promise.all([loadSalesFeed(auth.supabase, auth.user.id, connection), loadPresets(auth.supabase, auth.user.id)]);
  if ("error" in feed) return NextResponse.json({ error: "Couldn't read your sales from eBay. Try again in a minute." }, { status: 502 });
  const sales = feed.sales.map((s) => ({ orderId: s.orderId ?? null, title: s.title, itemType: s.itemType ?? null, shippingPaid: s.shippingPaid }));
  const report = weightReport(sales, feed.ledger, presets);
  return NextResponse.json({ ...report, enabled: presets.enabled, financesAvailable: feed.finances.available }, { headers: { "Cache-Control": "no-store" } });
}

// POST { key, weightOz }: the seller tapped Use on a suggestion. Changes
// that one preset's weight (new listings only; live listings untouched).
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { key?: unknown; weightOz?: unknown } | null;
  const oz = Number(b?.weightOz);
  if (!b || typeof b.key !== "string" || !Number.isFinite(oz) || oz < 1 || oz > MAX_PACKAGE_OZ) return NextResponse.json({ error: "Pick a weight." }, { status: 400 });
  const current = await loadPresets(auth.supabase, auth.user.id);
  if (!current.presets.some((p) => p.key === b.key)) return NextResponse.json({ error: "Unknown preset." }, { status: 400 });
  const parsed = parsePresetsBody({
    enabled: current.enabled,
    presets: current.presets.map((p) => ({ key: p.key, weightOz: p.key === b.key ? Math.ceil(oz) : p.weightOz, packageType: p.packageType, lengthIn: p.lengthIn, widthIn: p.widthIn, heightIn: p.heightIn })),
  });
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, shipping_presets: parsed.value }, { onConflict: "user_id" });
  if (error) return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
