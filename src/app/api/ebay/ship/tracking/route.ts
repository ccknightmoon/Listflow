import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { inventoryRequest, isValidEbayItemId } from "@/lib/ebay-inventory";
import { CARRIERS, shippingFulfillmentBody, validTracking, type Carrier } from "@/lib/ship-tracking";
import { invalidateDashboardSummary } from "@/lib/dashboard-summary";

export const runtime = "nodejs";

// Plan item 22: add a tracking number (label bought outside eBay) and mark
// the order shipped: Fulfillment API getOrder -> createShippingFulfillment
// (scope sell.fulfillment). Only ever called from a button the seller presses.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 400 });

  const b = (await req.json().catch(() => ({}))) as { itemId?: string; orderId?: string; tracking?: string; carrier?: string };
  if (!b.itemId || !isValidEbayItemId(b.itemId)) return NextResponse.json({ error: "Invalid eBay item number" }, { status: 400 });
  if (!b.orderId || !/^[0-9A-Za-z-]{3,60}$/.test(b.orderId)) return NextResponse.json({ error: "eBay didn't give this sale an order number, so add tracking on eBay." }, { status: 400 });
  if (!b.tracking || !validTracking(b.tracking)) return NextResponse.json({ error: "That tracking number doesn't look right." }, { status: 400 });
  if (!b.carrier || !(CARRIERS as readonly string[]).includes(b.carrier)) return NextResponse.json({ error: "Pick the carrier." }, { status: 400 });

  return ebayContext.run(connection, async () => {
    try {
      const path = `/sell/fulfillment/v1/order/${encodeURIComponent(b.orderId!)}`;
      const got = await inventoryRequest("GET", path);
      if (got.status === 401 || got.status === 403) return NextResponse.json({ error: "Adding tracking needs eBay's orders permission: Settings → eBay → Reconnect.", reconnect: true }, { status: 400 });
      if (got.status >= 400) return NextResponse.json({ error: `eBay couldn't find that order (HTTP ${got.status}).` }, { status: 400 });
      const body = shippingFulfillmentBody(got.data, b.itemId!, b.tracking!, b.carrier as Carrier);
      if (!body) return NextResponse.json({ error: "This item is already marked shipped on eBay." }, { status: 409 });
      const r = await inventoryRequest("POST", `${path}/shipping_fulfillment`, body);
      if (r.status >= 300) {
        const errs = (r.data as { errors?: Array<{ message?: string; longMessage?: string }> }).errors ?? [];
        return NextResponse.json({ error: errs[0]?.longMessage || errs[0]?.message || `eBay didn't take the tracking number (HTTP ${r.status}).` }, { status: 400 });
      }
      invalidateDashboardSummary(auth.user!.id);
      return NextResponse.json({ success: true });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  });
}
