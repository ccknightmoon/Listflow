import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { getServiceClient } from "@/lib/supabase-service";
import { refreshWatcherOffers } from "@/lib/approvals-cron";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST -> asks eBay again who can get an offer, when the waiting list is more
// than 2 hours old. Plans only: nothing is ever sent from here.
export async function POST() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ refreshed: false, reason: "not connected" });
  const r = await refreshWatcherOffers(getServiceClient(), auth.user.id, connection);
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
