import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { loadOwnSales } from "@/lib/own-sales-server";
import { ownSalesSummary } from "@/lib/own-sales-pricing";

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
  const own = await loadOwnSales(auth.supabase, auth.user.id, connection);
  if (own.error) return NextResponse.json({ error: own.error }, { status: 200 });
  return NextResponse.json({ summary: ownSalesSummary(q, own.sales), feedStart: own.feedStart });
}
