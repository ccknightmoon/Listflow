import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { buildVolumeDiscount, createVolumeDiscount, RECOMMENDED_VOLUME_TIERS, validVolumeTiers } from "@/lib/ebay-marketing";
import { getServiceClient } from "@/lib/supabase-service";

export const runtime = "nodejs";

// Store-wide "Buy 2, save X%" on eBay (review item 21). GET = what Listflow
// last set up; POST {tiers:[10,15]} = create it now (the seller taps it;
// nothing runs by itself). Logged in automation_log (migration 061).
type Row = { detail: { tiers?: number[]; endDate?: string } | null; created_at: string; status: string | null };

async function latest(db: ReturnType<typeof getServiceClient>, userId: string): Promise<Row | null> {
  const { data, error } = await db.from("automation_log").select("detail, created_at, status").eq("user_id", userId).eq("kind", "volume_discount").order("created_at", { ascending: false }).limit(1);
  if (error) return null;
  return ((data ?? [])[0] as Row | undefined) ?? null;
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  const last = await latest(getServiceClient(), auth.user.id);
  const active = last?.status === "done" && !!last.detail?.endDate && Date.parse(last.detail.endDate) > Date.now();
  return NextResponse.json({
    recommended: RECOMMENDED_VOLUME_TIERS,
    canMarketing: !!connection && hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.marketing),
    active: active ? { tiers: last!.detail!.tiers ?? [], endDate: last!.detail!.endDate, createdAt: last!.created_at } : null,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { tiers?: unknown } | null;
  const tiers = body?.tiers ?? [...RECOMMENDED_VOLUME_TIERS];
  if (!validVolumeTiers(tiers)) return NextResponse.json({ error: "Each step must be 5-80% and deeper than the one before." }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  if (!hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.marketing)) return NextResponse.json({ error: "Needs eBay's marketing permission: tap “Reconnect eBay” in Settings → eBay.", reconnect: true }, { status: 400 });
  const db = getServiceClient();
  const last = await latest(db, auth.user.id);
  if (last?.status === "done" && last.detail?.endDate && Date.parse(last.detail.endDate) > Date.now() + 7 * 86_400_000) {
    return NextResponse.json({ error: "A Listflow multi-buy discount is already running. Change or end it in Seller Hub → Marketing → Discounts." }, { status: 409 });
  }
  const promo = buildVolumeDiscount(tiers, new Date(Date.now() + 60_000));
  const { data: pending } = await db.from("automation_log").insert({ user_id: auth.user.id, kind: "volume_discount", status: "pending", detail: { tiers, endDate: promo.endDate } }).select("id").single();
  const r = await ebayContext.run(connection, () => createVolumeDiscount(promo)).catch((e) => ({ ok: false, error: (e as Error).message }));
  if (pending) await db.from("automation_log").update({ status: r.ok ? "done" : "failed", detail: { tiers, endDate: promo.endDate, error: r.ok ? undefined : r.error } }).eq("id", (pending as { id: number }).id);
  if (!r.ok) return NextResponse.json({ error: `eBay didn't accept it: ${r.error}` }, { status: 502 });
  return NextResponse.json({ ok: true, tiers, endDate: promo.endDate });
}
