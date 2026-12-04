import { NextRequest, NextResponse } from "next/server";
import { tradingRequest, isValidEbayItemId } from "@/lib/ebay-inventory";
import { requireUser } from "@/lib/auth";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { MIN_PRICE, priceFloor } from "@/lib/price-floor";
import { isInventoryModelResponse, updateInventoryListingPrice } from "@/lib/legacy-inventory";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  // This changes listings: drop the cached listings now and again once the
  // response is sent, so the next Listings view reads fresh from eBay.
  invalidateListingsAround(auth.user.id);
  const { supabase } = auth;

  const connection = await requireEbayConnection(auth);
  if (!connection) {
    return NextResponse.json({ error: "eBay not connected. Authorize your account first.", connect: true }, { status: 400 });
  }

  return ebayContext.run(connection, async () => {
  try {
    const { listingId, price, draftId, minPrice, keepAboveOfferFloor } = await req.json();
    if (!listingId || !price) return NextResponse.json({ error: "listingId and price required" }, { status: 400 });
    if (!isValidEbayItemId(String(listingId))) {
      return NextResponse.json({ error: "Invalid eBay listing ID" }, { status: 400 });
    }

    const numPrice = parseFloat(price);
    if (isNaN(numPrice) || numPrice <= 0) return NextResponse.json({ error: "Invalid price" }, { status: 400 });

    // Server-side floor: never below eBay's $0.99 minimum, and never below
    // what the item cost (when it's a Listflow draft with a known cost).
    let floor = MIN_PRICE;
    let costBasis: number | null = null;
    let offerFloor: number | null = null;
    if (draftId) {
      const first = await supabase
        .from("drafts")
        .select("cost_basis, best_offer_floor")
        .eq("id", draftId)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      let draft: unknown = first.data;
      // Before migration 035 there's no floor column.
      if (first.error && /best_offer_floor/.test(first.error.message)) {
        draft = (await supabase.from("drafts").select("cost_basis").eq("id", draftId).eq("user_id", auth.user.id).maybeSingle()).data;
      }
      const row = (draft ?? null) as { cost_basis?: unknown; best_offer_floor?: unknown } | null;
      const c = row?.cost_basis != null ? Number(row.cost_basis) : NaN;
      if (Number.isFinite(c) && c > 0) costBasis = c;
      const f = row?.best_offer_floor != null ? Number(row.best_offer_floor) : NaN;
      if (Number.isFinite(f) && f > 0) offerFloor = f;
    }
    floor = priceFloor(costBasis);
    if (numPrice < floor) {
      return NextResponse.json(
        { error: costBasis && floor > MIN_PRICE ? `Price can't go below what you paid ($${floor.toFixed(2)}).` : `eBay's minimum price is $${MIN_PRICE.toFixed(2)}.`, floor },
        { status: 400 }
      );
    }
    // Bulk price drops (Dec 2026) also send their own per-item minimum and
    // ask to stay above the Best Offer floor -- re-checked here so a stale
    // page can't push a listing under either.
    const min = Number(minPrice);
    if (minPrice != null && Number.isFinite(min) && Math.round(numPrice * 100) < Math.round(min * 100)) {
      return NextResponse.json({ error: `Price can't go below your minimum ($${min.toFixed(2)}).`, floor: min }, { status: 400 });
    }
    if (keepAboveOfferFloor && offerFloor != null && Math.round(numPrice * 100) <= Math.round(offerFloor * 100)) {
      return NextResponse.json({ error: `Price must stay above your Best Offer floor ($${offerFloor.toFixed(2)}).`, floor: offerFloor }, { status: 400 });
    }

    const result = await tradingRequest(
      "ReviseFixedPriceItem",
      `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>${listingId}</ItemID><StartPrice>${numPrice.toFixed(2)}</StartPrice></Item></ReviseFixedPriceItemRequest>`
    );

    // Listings made earlier with the Inventory API can't be revised through
    // Trading (error 21919474): change the price through their offer.
    if (isInventoryModelResponse(result.body)) {
      let sku: string | null = null;
      if (draftId) {
        const { data: d } = await supabase.from("drafts").select("custom_sku").eq("id", draftId).eq("user_id", auth.user.id).maybeSingle();
        sku = (d?.custom_sku as string | null) ?? null;
      }
      const inv = await updateInventoryListingPrice(String(listingId), numPrice, sku);
      if (!inv.success) return NextResponse.json({ error: inv.error }, { status: 400 });
    } else if (!result.body.includes("<Ack>Success</Ack>") && !result.body.includes("<Ack>Warning</Ack>")) {
      const errMsg = result.body.match(/<LongMessage>([\s\S]*?)<\/LongMessage>/)?.[1]?.trim()
        || result.body.match(/<ShortMessage>([\s\S]*?)<\/ShortMessage>/)?.[1]?.trim()
        || "eBay update failed";
      return NextResponse.json({ error: errMsg }, { status: 400 });
    }

    // Keep Supabase in sync for Listflow items
    if (draftId) {
      await supabase.from("drafts").update({ suggested_price: numPrice }).eq("id", draftId).eq("user_id", auth.user.id);
    }

    return NextResponse.json({ success: true, price: numPrice });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
  });
}
