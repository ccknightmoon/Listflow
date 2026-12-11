import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchTraffic } from "@/lib/ebay-traffic";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { loadOwnSales } from "@/lib/own-sales-server";
import { selectAllRows } from "@/lib/db-pages";
import { buildFunnel, FUNNEL_DAYS, type FunnelRow } from "@/lib/category-funnel";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: store funnel by category, last 30 days (read-only). Cached per seller
// for an hour (eBay's traffic report updates about daily); ?refresh=1 skips it.
const cache = new Map<string, { at: number; body: { rows: FunnelRow[]; days: number; traffic: boolean; note?: string } }>();
const TTL = 60 * 60_000;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const refresh = new URL(req.url).searchParams.get("refresh") === "1";
  const hit = cache.get(userId);
  if (!refresh && hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ rows: [], days: FUNNEL_DAYS, traffic: false, note: "Connect eBay first." });

  const canTraffic = hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.analytics);
  const [liveRows, own, traffic] = await Promise.all([
    selectAllRows<Record<string, unknown>>(() => auth.supabase.from("drafts").select("ebay_listing_id, item_type, suggested_price").eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null).is("lot_parent_id", null), { maxRows: 20_000 }),
    loadOwnSales(auth.supabase, userId, connection),
    canTraffic
      ? ebayContext.run(connection, () => fetchTraffic()).catch((e: Error) => ({ rows: [], error: e.message }))
      : Promise.resolve({ rows: [], error: "Views need one more eBay permission: tap Reconnect eBay in Settings." }),
  ]);
  const live = liveRows.data.map((d) => ({ listingId: String(d.ebay_listing_id), category: (d.item_type as string) ?? null, price: Number(d.suggested_price) || 0 }));
  const sales = own.sales.map((s) => ({ category: s.itemType ?? s.category ?? null, price: s.price, soldAt: s.soldAt }));
  const rows = buildFunnel(live, traffic.rows, sales);
  const note = "error" in traffic && traffic.error ? traffic.error : own.error;
  const body = { rows, days: FUNNEL_DAYS, traffic: !("error" in traffic && traffic.error), ...(note ? { note } : {}) };
  if (body.traffic) cache.set(userId, { at: Date.now(), body });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
