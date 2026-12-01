import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchFinanceTransactions } from "@/lib/ebay-finances";
import { periodFor } from "@/lib/tax-export";
import { loadSoldItems } from "@/lib/tax-inputs-server";
import { monthlyProfit } from "@/lib/store-profit";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET ?year=2026 -> whole-store profit by month (read-only; eBay Finances + entered costs).
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const year = Number(new URL(req.url).searchParams.get("year") ?? new Date().getUTCFullYear());
  if (!Number.isInteger(year) || year < 2015 || year > 2100) return NextResponse.json({ error: "Pick a year." }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first." }, { status: 400 });
  const period = periodFor(year);
  const fin = await ebayContext.run(connection, () => fetchFinanceTransactions(period.start, Math.min(period.end, Date.now())));
  if (!fin) return NextResponse.json({ error: "Couldn't read eBay Finances (reconnect eBay if this keeps happening)." }, { status: 502 });
  const sold = await loadSoldItems(auth.supabase, auth.user.id, connection, period);
  const { months, total } = monthlyProfit(fin.ledger, sold, year);
  const missing = sold.filter((s) => s.cost == null).sort((a, b) => b.soldAt.localeCompare(a.soldAt)).slice(0, 50).map((s) => ({ title: s.title, soldAt: s.soldAt, draftId: s.draftId ?? null, listingId: s.listingId, imported: !!s.imported }));
  return NextResponse.json({ year, months, total, missing, truncated: fin.truncated }, { headers: { "Cache-Control": "no-store" } });
}
