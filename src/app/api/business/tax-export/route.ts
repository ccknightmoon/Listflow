import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchFinanceTransactions } from "@/lib/ebay-finances";
import { buildTaxCsv, periodFor } from "@/lib/tax-export";
import { loadSoldItems } from "@/lib/tax-inputs-server";
import { loadTaxPack } from "@/lib/tax-pack-server";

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

  // Sold items + cost (Listflow items, eBay-app imports and feed-only sales).
  const [sold, pack] = await Promise.all([
    loadSoldItems(auth.supabase, auth.user.id, connection, period),
    loadTaxPack(auth.supabase, auth.user.id, period),
  ]);

  const { csv, summary } = buildTaxCsv({ period, ledger: fin.ledger, sold, truncated: fin.truncated, expenses: pack.expenses, stock: pack.stock });
  if (sp.get("format") === "json") return NextResponse.json({ period: period.label, summary, stockDay: pack.stock.day, rateGuess: pack.expenses.rateGuess, truncated: fin.truncated });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="listflow-tax-${period.label.replace(/\s+/g, "-")}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
