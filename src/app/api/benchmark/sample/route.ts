import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { sampleIds } from "@/lib/benchmark";

export const runtime = "nodejs";
export const maxDuration = 60;

// READ-ONLY. Picks N of the seller's active listings for the accuracy
// benchmark (evenly spread across the list). Nothing is changed on eBay.
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected." }, { status: 400 });
  const url = new URL(req.url);
  const n = Math.max(1, Math.min(60, Number(url.searchParams.get("n")) || 40));
  // source=listflow: only listings Sel published FROM Listflow (AI draft, then
  // his corrections) -- the cleanest ground truth. Imported eBay-app listings
  // are left out. Read from Listflow's own table; GetItem reads the final version.
  if (url.searchParams.get("source") === "listflow") {
    const { data, error } = await auth.supabase
      .from("drafts")
      .select("ebay_listing_id, ebay_listed_at")
      .eq("user_id", auth.user.id)
      .not("ebay_listing_id", "is", null)
      .is("imported_from_ebay_at", null)
      .order("ebay_listed_at", { ascending: false, nullsFirst: false })
      .limit(500);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const ids = (data ?? []).map((d) => String(d.ebay_listing_id)).filter(Boolean);
    return NextResponse.json({ total: ids.length, ids: sampleIds(ids, n), source: "listflow" });
  }
  return ebayContext.run(connection, async () => {
    const active = await fetchAllOfListType("ActiveList");
    if (isListTypeError(active)) return NextResponse.json({ error: active.error }, { status: 502 });
    const ids = active.items.map((x) => toListing(x, "active").listingId).filter(Boolean);
    return NextResponse.json({ total: ids.length, ids: sampleIds(ids, n) });
  });
}
