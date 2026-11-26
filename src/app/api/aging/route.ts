import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { runAging } from "@/lib/aging-server";
import { bucketByAge } from "@/lib/aging";

export const runtime = "nodejs";
export const maxDuration = 30;

// Aging board + read-only preview of the price-drop ladder ("if it ran
// now"). Reads eBay (live listings) and the database; changes nothing.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ available: false, reason: "Connect eBay first." });
  const run = await runAging({ db: auth.supabase as never, connection }, auth.user.id, { send: false, previewEnabled: true });
  const buckets = run.items ? bucketByAge(run.items, Date.now()) : [];
  const { data: log } = await auth.supabase
    .from("price_drop_log")
    .select("ebay_listing_id, percent, from_price, to_price, mode, status, detail, created_at")
    .eq("user_id", auth.user.id)
    .order("created_at", { ascending: false })
    .limit(50);
  return NextResponse.json({ ...run, items: undefined, buckets, log: log ?? [] });
}
