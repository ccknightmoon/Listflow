import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { fetchOpenReturns, returnHistoryPath } from "@/lib/ebay-returns";
import { logAppEvent } from "@/lib/app-events";
import { internationalCheck, pickPolicy, topRatedPlusCheck, EIS_HELP_URL, type RawReturnPolicy, type RawShippingPolicy } from "@/lib/policy-check";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: Top Rated Plus check (advisor #3) + international buyers check (#4).
// Read-only (Account API policies, sell.account.readonly). Nothing changes.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  return ebayContext.run(connection, async () => {
    const [ship, ret] = await Promise.all([
      inventoryRequest("GET", "/sell/account/v1/fulfillment_policy?marketplace_id=EBAY_US").catch(() => null),
      inventoryRequest("GET", "/sell/account/v1/return_policy?marketplace_id=EBAY_US").catch(() => null),
    ]);
    if (!ship || ship.status >= 400 || !ret || ret.status >= 400) {
      await logAppEvent(auth.supabase, auth.user!.id, { source: "server", level: "warning", code: "ebay.policy_check_unread", message: "Couldn't read shipping/return policies for the Top Rated Plus check.", detail: { ship: ship?.status ?? null, ret: ret?.status ?? null } });
      return NextResponse.json({ error: "eBay didn't answer just now. Try again later." }, { status: 502 });
    }
    const ships = (ship.data as { fulfillmentPolicies?: RawShippingPolicy[] }).fulfillmentPolicies ?? [];
    const calculated = ships.filter((p) => p.shippingOptions?.some((o) => (o.optionType ?? "").toUpperCase() === "DOMESTIC" && (o.costType ?? "").toUpperCase() === "CALCULATED"));
    const shipping = pickPolicy(calculated.length ? calculated : ships, (p) => p.fulfillmentPolicyId, connection.policies.shippingCalculatedId);
    const returns = pickPolicy((ret.data as { returnPolicies?: RawReturnPolicy[] }).returnPolicies ?? [], (p) => p.returnPolicyId, connection.policies.returnPolicyId);

    // Own numbers for the free-returns cost note (6 months, best effort).
    let own = { sales: 0, returns: 0, avgShipping: null as number | null };
    try {
      const [feed, hist] = await Promise.all([loadSalesFeed(auth.supabase, auth.user!.id, connection), fetchOpenReturns(returnHistoryPath(180))]);
      if (!("error" in feed)) {
        const labels = feed.finances.labels.map((l) => Math.abs(l.amount)).filter((n) => n > 0);
        own = { sales: feed.sales.length, returns: hist.error ? 0 : hist.returns.length, avgShipping: labels.length ? labels.reduce((a, b) => a + b, 0) / labels.length : null };
      }
    } catch { /* note is optional */ }

    return NextResponse.json({
      topRatedPlus: topRatedPlusCheck(shipping, returns, own),
      international: internationalCheck(shipping),
      eisHelpUrl: EIS_HELP_URL,
      programUrl: "https://www.ebay.com/sellercenter/protections/top-rated-program",
    }, { headers: { "Cache-Control": "no-store" } });
  });
}
