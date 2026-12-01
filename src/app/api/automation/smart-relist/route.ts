import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { runSmartRelist } from "@/lib/smart-relist-server";
import { RELIST_SKIP_LABELS } from "@/lib/smart-relist";
import { getServiceClient } from "@/lib/supabase-service";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: read-only preview of what smart relisting would end + relist now (eBay READS only).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ available: false, reason: "Connect eBay first." });
  const run = await runSmartRelist({ db: auth.supabase as never, connection }, auth.user.id, { send: false });
  const { data: log } = await auth.supabase.from("automation_log").select("ebay_listing_id, detail, created_at").eq("user_id", auth.user.id).eq("kind", "smart_relist").order("created_at", { ascending: false }).limit(30);
  return NextResponse.json({ ...run, labels: RELIST_SKIP_LABELS, log: log ?? [] });
}

// POST {listingIds:[...]}: relist those now. Writes to eBay, so it needs the
// Settings switch ON *and* SMART_RELIST_ENABLED=1 (runSmartRelist checks both).
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { listingIds?: unknown } | null;
  const ids = Array.isArray(body?.listingIds) ? body!.listingIds.filter((x): x is string => typeof x === "string" && /^\d{9,15}$/.test(x)).slice(0, 25) : [];
  if (!ids.length) return NextResponse.json({ error: "Pick at least one listing." }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  const run = await runSmartRelist({ db: auth.supabase as never, logDb: getServiceClient() as never, connection }, auth.user.id, { send: true, only: ids });
  return NextResponse.json(run);
}
