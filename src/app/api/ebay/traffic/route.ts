import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchTraffic, type ListingTraffic } from "@/lib/ebay-traffic";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";

export const runtime = "nodejs";

// Views + impressions per listing, last 30 days (read-only). Cached per
// seller for an hour (eBay updates this report about daily).
const cache = new Map<string, { at: number; rows: ListingTraffic[] }>();
const TTL = 60 * 60_000;

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const hit = cache.get(auth.user.id);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json({ available: true, rows: hit.rows });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ available: false, rows: [], reason: "Connect eBay first." });
  if (!hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.analytics)) {
    return NextResponse.json({ available: false, rows: [], reconnect: true, reason: "Views need one more eBay permission — tap “Reconnect eBay to unlock” in Settings." });
  }
  const r = await ebayContext.run(connection, () => fetchTraffic()).catch((e: Error) => ({ rows: [], error: e.message, reconnect: false }));
  if (r.error) return NextResponse.json({ available: false, rows: [], reason: r.error, reconnect: !!r.reconnect });
  cache.set(auth.user.id, { at: Date.now(), rows: r.rows });
  return NextResponse.json({ available: true, rows: r.rows });
}
