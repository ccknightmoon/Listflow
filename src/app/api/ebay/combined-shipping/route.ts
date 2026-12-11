import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { checkCombinedShipping, COMBINED_HELP_URL } from "@/lib/combined-shipping";

export const runtime = "nodejs";

// GET: is combined shipping set up so Buy 2 / Buy 3 works? Read-only
// (Account API v2 combined_shipping_rules, sell.account.readonly).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  const r = await ebayContext.run(connection, () => inventoryRequest("GET", "/sell/account/v2/combined_shipping_rules", undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" })).catch(() => null);
  const ok = r && r.status >= 200 && r.status < 300;
  const check = checkCombinedShipping(ok ? r.data : null);
  return NextResponse.json({ ...check, helpUrl: COMBINED_HELP_URL }, { headers: { "Cache-Control": "no-store" } });
}
