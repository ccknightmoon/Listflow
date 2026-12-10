import { NextRequest, NextResponse } from "next/server";
import { isValidEbayItemId } from "@/lib/ebay-inventory";
import { requireUser } from "@/lib/auth";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { MIN_PRICE, priceFloor } from "@/lib/price-floor";
import { keepAutoAcceptShare, reviseListingFloor, reviseListingPrice } from "@/lib/ebay-price";
import { floorForNewPrice, floorFromPercent } from "@/lib/price-autopilot";
import { OFFER_FLOOR_ERROR } from "@/lib/offer-floor-error";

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
    let sku: string | null = null;
    let oldPrice: number | null = null;
    if (draftId) {
      const first = await supabase
        .from("drafts")
        .select("cost_basis, best_offer_floor, custom_sku, suggested_price")
        .eq("id", draftId)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      let draft: unknown = first.data;
      // Before migration 035 there's no floor column.
      if (first.error && /best_offer_floor/.test(first.error.message)) {
        draft = (await supabase.from("drafts").select("cost_basis").eq("id", draftId).eq("user_id", auth.user.id).maybeSingle()).data;
      }
      const row = (draft ?? null) as { cost_basis?: unknown; best_offer_floor?: unknown; custom_sku?: unknown; suggested_price?: unknown } | null;
      if (row?.suggested_price != null && Number.isFinite(Number(row.suggested_price))) oldPrice = Number(row.suggested_price);
      if (typeof row?.custom_sku === "string" && row.custom_sku) sku = row.custom_sku;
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

    // A floor at/above the new price would auto-decline every offer on eBay
    // and can make eBay refuse the price drop: move it down first (same % of
    // price; it's under the old price too). Saved only if eBay took it.
    const wantFloor = offerFloor != null && Math.round(offerFloor * 100) >= Math.round(numPrice * 100)
      ? floorForNewPrice(numPrice, oldPrice, offerFloor, costBasis)
      : undefined;
    let movedFloor = wantFloor !== undefined && (await reviseListingFloor(String(listingId), wantFloor)) ? wantFloor : undefined;

    // Price-only change (no re-check of item specifics); see ebay-price.ts.
    let result = await reviseListingPrice(String(listingId), numPrice, sku);
    // A listing made in the eBay app can carry a floor Listflow never saw:
    // eBay refuses the drop because of it. Set a floor of 80% of the new price, then retry once.
    if (!result.ok && movedFloor === undefined && OFFER_FLOOR_ERROR.test(result.error ?? "")) {
      const f2 = floorFromPercent(numPrice, 80, costBasis);
      // null would switch Best Offer off on eBay: never do that silently.
      if (f2 != null && await reviseListingFloor(String(listingId), f2)) {
        movedFloor = f2;
        result = await reviseListingPrice(String(listingId), numPrice, sku);
      }
    }
    if (!result.ok) {
      if (movedFloor !== undefined && draftId) await supabase.from("drafts").update({ best_offer_floor: movedFloor }).eq("id", draftId).eq("user_id", auth.user.id);
      return NextResponse.json({ error: result.error ?? "eBay update failed" }, { status: 400 });
    }

    // A raise leaves eBay's old auto-accept dollar amount behind: keep its share of the price.
    if (oldPrice != null && numPrice > oldPrice) await keepAutoAcceptShare(String(listingId), oldPrice, numPrice);

    // Keep Supabase in sync for Listflow items
    if (draftId) {
      await supabase.from("drafts").update({ suggested_price: numPrice, ...(movedFloor !== undefined ? { best_offer_floor: movedFloor } : {}) }).eq("id", draftId).eq("user_id", auth.user.id);
    }

    return NextResponse.json({ success: true, price: numPrice });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
  });
}
