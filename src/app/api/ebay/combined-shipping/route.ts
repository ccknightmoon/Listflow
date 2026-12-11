import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { checkCombinedShipping, COMBINED_HELP_URL } from "@/lib/combined-shipping";
import { logAppEvent } from "@/lib/app-events";

export const runtime = "nodejs";

// GET: is combined shipping set up so Buy 2 / Buy 3 works? Read-only
// (Account API v2 combined_shipping_rules, sell.account.readonly).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  let failure: string | null = null;
  const r = await ebayContext.run(connection, () => inventoryRequest("GET", "/sell/account/v2/combined_shipping_rules", undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" })).catch((e: Error) => { failure = e.message; return null; });
  const ok = !!r && r.status >= 200 && r.status < 300;
  // 404 / 204 = no combined-shipping rules set up on the account at all.
  const none = !!r && (r.status === 404 || r.status === 204);
  const check = checkCombinedShipping(ok ? r.data ?? {} : none ? {} : null);
  if (check.status === "unknown") {
    await logAppEvent(auth.supabase, auth.user.id, { source: "server", level: "warning", code: "ebay.combined_shipping_unread", message: "Couldn't read combined-shipping rules from eBay.", detail: r ? { status: r.status, data: r.data } : { error: failure } });
  }
  return NextResponse.json({ ...check, helpUrl: COMBINED_HELP_URL }, { headers: { "Cache-Control": "no-store" } });
}
