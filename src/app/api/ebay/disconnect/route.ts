import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { getServiceClient } from "@/lib/supabase-service";
import { clearEbayDataFor } from "@/lib/ebay-account-deletion";
import { invalidateListings } from "@/lib/ebay-listings";

export const runtime = "nodejs";

// POST: Settings → "Disconnect eBay". Deletes this seller's eBay connection
// (the encrypted refresh token Listflow uses to act on eBay, eBay ids, policy
// ids) and eBay-derived history/state. Drafts, photos and entered costs stay.
// Listflow can't act on eBay afterwards; to also remove the app on eBay's
// side the seller uses eBay's own "third-party app permissions" page (link
// returned and shown). Nothing is sent to eBay.
export async function POST() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  try {
    const { cleared } = await clearEbayDataFor(getServiceClient(), auth.user.id);
    invalidateListings(auth.user.id);
    return NextResponse.json({ ok: true, cleared, ebayPermissionsUrl: "https://accountsettings.ebay.com/uas/thirdpartypermissions" });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't disconnect: ${(e as Error).message}` }, { status: 500 });
  }
}
