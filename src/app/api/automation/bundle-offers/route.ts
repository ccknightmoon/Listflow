import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { runBundleOffers } from "@/lib/bundle-offers-server";
import { BUNDLE_SKIP_LABELS } from "@/lib/bundle-offers";
import { getServiceClient } from "@/lib/supabase-service";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: read-only preview (who would get which bundle, with the exact message).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ available: false, reason: "Connect eBay first." });
  const run = await runBundleOffers({ db: auth.supabase as never, connection }, auth.user.id, { send: false });
  return NextResponse.json({ ...run, labels: BUNDLE_SKIP_LABELS });
}

// POST {buyers:[...]}: send now. Needs the Settings switch + BUNDLE_OFFERS_ENABLED=1 (checked in runBundleOffers).
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { buyers?: unknown } | null;
  const buyers = Array.isArray(body?.buyers) ? body!.buyers.filter((x): x is string => typeof x === "string" && x.length < 80).slice(0, 25) : [];
  if (!buyers.length) return NextResponse.json({ error: "Pick at least one buyer." }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  return NextResponse.json(await runBundleOffers({ db: auth.supabase as never, logDb: getServiceClient() as never, connection }, auth.user.id, { send: true, only: buyers }));
}
