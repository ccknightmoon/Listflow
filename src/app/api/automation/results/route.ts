import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { automationResults, resultLine, type ActionRow } from "@/lib/automation-results";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: Approvals → "What it earned": price drops and offers to watchers
// Listflow sent in the last 60 days, and how many of those items sold within
// 14 days (own sales only). Read-only.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const [drops, offers] = await Promise.all([
    auth.supabase.from("price_drop_log").select("ebay_listing_id, created_at").eq("user_id", userId).eq("status", "done").gte("created_at", since).limit(5000),
    auth.supabase.from("auto_offer_log").select("ebay_listing_id, created_at").eq("user_id", userId).in("status", ["sent", "pending"]).gte("created_at", since).limit(5000),
  ]);
  const actions: ActionRow[] = [
    ...(drops.data ?? []).filter((r) => r.ebay_listing_id).map((r) => ({ kind: "price_drops" as const, listingId: String(r.ebay_listing_id), at: String(r.created_at) })),
    ...(offers.data ?? []).filter((r) => r.ebay_listing_id).map((r) => ({ kind: "watcher_offers" as const, listingId: String(r.ebay_listing_id), at: String(r.created_at) })),
  ];
  if (!actions.length) return NextResponse.json({ results: [], lines: [] });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  const feed = await loadSalesFeed(auth.supabase, userId, connection);
  if ("error" in feed) return NextResponse.json({ error: "Couldn't read your sales just now." }, { status: 502 });
  const results = automationResults(actions, feed.sales.map((s) => ({ listingId: s.listingId, soldAt: s.soldAt, itemTotal: s.itemTotal })));
  return NextResponse.json({ results, lines: results.filter((r) => r.items > 0).map(resultLine) }, { headers: { "Cache-Control": "no-store" } });
}
