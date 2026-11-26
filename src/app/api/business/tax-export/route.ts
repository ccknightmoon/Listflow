import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchFinanceTransactions } from "@/lib/ebay-finances";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { buildTaxCsv, periodFor, type SoldItemCost } from "@/lib/tax-export";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET ?year=2026[&quarter=1..4][&format=json] -> CSV download (read-only).
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const sp = new URL(req.url).searchParams;
  const year = Number(sp.get("year") ?? new Date().getUTCFullYear());
  const quarter = sp.get("quarter") ? Number(sp.get("quarter")) : null;
  if (!Number.isInteger(year) || year < 2015 || year > 2100 || (quarter != null && ![1, 2, 3, 4].includes(quarter))) {
    return NextResponse.json({ error: "Pick a year (and optionally a quarter 1–4)." }, { status: 400 });
  }
  const period = periodFor(year, quarter);
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first." }, { status: 400 });
  const end = Math.min(period.end, Date.now());
  const fin = await ebayContext.run(connection, () => fetchFinanceTransactions(period.start, end));
  if (!fin) return NextResponse.json({ error: "Couldn't read eBay Finances (reconnect eBay if this keeps happening)." }, { status: 502 });

  // Sold items + cost: drafts stamped sold_at (migration 047) + the last
  // ~90 days of sales from the Sales feed (covers sales before 047).
  const sold = new Map<string, SoldItemCost>();
  const { data: stamped, error } = await auth.supabase
    .from("drafts")
    .select("ebay_listing_id, title, sold_at, cost_basis")
    .eq("user_id", auth.user.id)
    .gte("sold_at", new Date(period.start).toISOString())
    .lt("sold_at", new Date(period.end).toISOString())
    .limit(20000);
  if (!error) for (const d of stamped ?? []) {
    sold.set(String(d.ebay_listing_id), { listingId: String(d.ebay_listing_id), title: d.title ?? "", soldAt: d.sold_at as string, cost: d.cost_basis == null ? null : Number(d.cost_basis) });
  }
  const feed = await loadSalesFeed(auth.supabase, auth.user.id, connection).catch(() => null);
  if (feed && !("error" in feed)) for (const s of feed.sales) {
    const key = s.listingId;
    if (sold.has(key)) continue;
    sold.set(key, { listingId: s.listingId, title: s.title, soldAt: s.soldAt, cost: s.costBasis });
  }

  const { csv, summary } = buildTaxCsv({ period, ledger: fin.ledger, sold: [...sold.values()], truncated: fin.truncated });
  if (sp.get("format") === "json") return NextResponse.json({ period: period.label, summary, truncated: fin.truncated });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="listflow-tax-${period.label.replace(/\s+/g, "-")}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
