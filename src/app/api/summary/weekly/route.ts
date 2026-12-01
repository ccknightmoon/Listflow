import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { weeklySummaryExact, weeklySummaryFromDb } from "@/lib/weekly-summary-server";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: this week's summary (read-only). Exact with eBay connected; Listflow's own records otherwise.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  const exact = connection ? await weeklySummaryExact(auth.supabase, auth.user.id, connection) : null;
  if (exact && !("error" in exact)) return NextResponse.json({ summary: exact }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ summary: await weeklySummaryFromDb(auth.supabase, auth.user.id), ...(exact && "error" in exact ? { warning: exact.error } : {}) });
}
