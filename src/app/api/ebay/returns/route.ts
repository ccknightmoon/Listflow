import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchOpenReturns } from "@/lib/ebay-returns";

export const runtime = "nodejs";

// Plan item 18: open returns, read-only. 200 with {error} so the page keeps its UI.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ returns: [], error: "eBay not connected.", connect: true });
  return ebayContext.run(connection, async () => {
    try {
      return NextResponse.json(await fetchOpenReturns());
    } catch (e) {
      return NextResponse.json({ returns: [], error: (e as Error).message || "Couldn't reach eBay." });
    }
  });
}
