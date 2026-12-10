import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { endItemByListingId, isValidEbayItemId } from "@/lib/ebay-inventory";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { ALREADY_ENDED, parseSoldElsewhere, SOLD_ELSEWHERE_LABEL } from "@/lib/sold-elsewhere";
import { logAppEvent } from "@/lib/app-events";
import { itemStatus } from "@/lib/trading-publish";

export const runtime = "nodejs";

// Plan item 24: it sold on Poshmark/Depop/... -> end the eBay listing right
// away (so it can't sell twice) and stamp the draft as sold, with where and
// for how much (books + taxes). Pressed by the seller; confirmed in the app.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { listingId?: unknown; draftId?: unknown; place?: unknown; price?: unknown } | null;
  const parsed = parseSoldElsewhere(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const listingId = typeof body?.listingId === "string" ? body.listingId : "";
  if (!isValidEbayItemId(listingId)) return NextResponse.json({ error: "Invalid eBay item number." }, { status: 400 });
  const draftId = typeof body?.draftId === "string" && /^[0-9a-f-]{36}$/i.test(body.draftId) ? body.draftId : null;

  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 400 });
  invalidateListingsAround(auth.user.id);
  const userId = auth.user.id;

  return ebayContext.run(connection, async () => {
    const end = await endItemByListingId(listingId);
    if (!end.success && end.error && !ALREADY_ENDED.test(end.error)) {
      return NextResponse.json({ error: `eBay didn't end the listing: ${end.error}. It is still live, so nothing was marked sold.` }, { status: 400 });
    }
    // "Cannot be ended" is also eBay's answer for a listing that just SOLD on
    // eBay: never stamp an eBay sale as sold elsewhere (it would count twice).
    if (!end.success && (await itemStatus(listingId)) === "Sold") {
      return NextResponse.json({ error: "This listing already sold on eBay, so it wasn't marked as sold somewhere else. Check Sales and To ship." }, { status: 409 });
    }
    const now = new Date().toISOString();
    let recorded = false;
    if (draftId) {
      const full = { sold_at: now, sold_elsewhere_platform: parsed.place, sold_elsewhere_price: parsed.price, ebay_scheduled_for: null };
      const { error } = await auth.supabase.from("drafts").update(full).eq("id", draftId).eq("user_id", userId);
      if (error) {
        // Before migration 065: at least stamp it sold.
        const { error: e2 } = await auth.supabase.from("drafts").update({ sold_at: now }).eq("id", draftId).eq("user_id", userId);
        recorded = !e2;
      } else recorded = true;
    }
    await logAppEvent(auth.supabase, userId, { source: "client", level: "info", code: "listing.sold_elsewhere", message: `Sold on ${SOLD_ELSEWHERE_LABEL[parsed.place]}${parsed.price != null ? ` for $${parsed.price.toFixed(2)}` : ""}: eBay listing ${listingId} ended.`, detail: { listingId, place: parsed.place, price: parsed.price } }).catch(() => false);
    return NextResponse.json({ success: true, recorded });
  });
}
