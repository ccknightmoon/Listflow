import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { runParityCheck, isAdmin } from "@/lib/ebay-modern/parity";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/admin/ebay-parity[?items=5] — READ-ONLY: compares legacy (Trading)
// vs modern eBay reads for the signed-in admin's OWN listings and orders and
// returns the field mismatches as JSON. Makes ~15–30 read calls; never writes.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!isAdmin(auth.user.id)) return NextResponse.json({ error: "Admins only (ADMIN_USER_IDS)." }, { status: 403 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected." }, { status: 400 });
  const items = Math.min(10, Math.max(1, parseInt(req.nextUrl.searchParams.get("items") ?? "5", 10) || 5));
  const report = await ebayContext.run(connection, () => runParityCheck({ sampleItems: items }));
  return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
}
