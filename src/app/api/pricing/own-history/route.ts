import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { ownSalesSummary, type OwnSale } from "@/lib/own-sales-pricing";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST { title, brand, itemType, size } -> similar items YOU sold, with
// real sold prices and days to sell. Read-only; uses the cached Sales feed.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
  const q = { title: str(b.title), brand: str(b.brand, 80), itemType: str(b.itemType, 80), size: str(b.size, 40) };
  if (!q.title && !q.brand) return NextResponse.json({ error: "Add a title or brand first." }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 200 });
  const feed = await loadSalesFeed(auth.supabase, auth.user.id, connection).catch((e: Error) => ({ error: e.message }));
  if ("error" in feed) return NextResponse.json({ error: feed.error }, { status: 200 });
  const ids = [...new Set(feed.sales.map((s) => s.listingId).filter(Boolean))];
  const attrs = new Map<string, { brand: string | null; item_type: string | null; size: string | null }>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await auth.supabase.from("drafts").select("ebay_listing_id, brand, item_type, size").eq("user_id", auth.user.id).in("ebay_listing_id", ids.slice(i, i + 200));
    for (const d of data ?? []) attrs.set(String(d.ebay_listing_id), d as never);
  }
  const sales: OwnSale[] = feed.sales.map((s) => {
    const a = attrs.get(s.listingId);
    return { listingId: s.listingId, title: s.title, price: s.qty > 0 ? s.itemTotal / s.qty : s.itemTotal, soldAt: s.soldAt, listedAt: s.listedAt, brand: a?.brand ?? null, itemType: a?.item_type ?? s.itemType ?? null, size: a?.size ?? null };
  });
  return NextResponse.json({ summary: ownSalesSummary(q, sales), feedStart: feed.feedStart });
}
