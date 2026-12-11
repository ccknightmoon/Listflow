import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchFinanceTransactions } from "@/lib/ebay-finances";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { promotedRoi, type RoiSummary } from "@/lib/promoted-roi";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: are Promoted Listings paying? Last 90 days of ad fees from eBay
// Finances next to the sales they helped (read-only). Cached an hour per
// seller; ?refresh=1 skips the cache.
const DAYS = 90;
const cache = new Map<string, { at: number; body: RoiSummary & { truncated: boolean } }>();
const TTL = 60 * 60_000;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const hit = cache.get(userId);
  if (new URL(req.url).searchParams.get("refresh") !== "1" && hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first." }, { status: 400 });
  const end = Date.now();
  const start = end - DAYS * 86_400_000;
  const [fin, feed] = await Promise.all([
    ebayContext.run(connection, () => fetchFinanceTransactions(start, end)),
    loadSalesFeed(auth.supabase, userId, connection).catch((e: Error) => ({ error: e.message })),
  ]);
  if (!fin) return NextResponse.json({ error: "Couldn't read eBay Finances (reconnect eBay if this keeps happening)." }, { status: 502 });
  const sales = "error" in feed ? [] : feed.sales.map((s) => ({ orderId: s.orderId ?? null, listingId: s.listingId, title: s.title, itemTotal: s.itemTotal, soldAt: s.soldAt }));
  const body = { ...promotedRoi(fin.ledger, sales, start, end), truncated: fin.truncated };
  cache.set(userId, { at: Date.now(), body });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
