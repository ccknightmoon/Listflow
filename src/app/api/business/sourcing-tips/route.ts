import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { loadOwnSales } from "@/lib/own-sales-server";
import { seasonalTips } from "@/lib/seasonal-tips";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: what to source now, from your own sales by month/type (read-only).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  const own = connection ? await loadOwnSales(auth.supabase, auth.user.id, connection, { includeOlder: true }) : { sales: [] };
  const r = seasonalTips(own.sales.map((s) => ({ soldAt: s.soldAt, itemType: s.itemType, category: s.category ?? null, price: s.price })), Date.now());
  return NextResponse.json({ ...r, sales: own.sales.length }, { headers: { "Cache-Control": "no-store" } });
}
