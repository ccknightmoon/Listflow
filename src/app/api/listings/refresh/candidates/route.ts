import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { selectAllRows } from "@/lib/db-pages";
import { fixCandidates, measureCandidates, refreshCandidates, TITLE_QUALITY_LIVE_AT, type CandidateRow, type FixRow, type MeasureRow } from "@/lib/listing-refresh";
import { classifyGarment, measurementKeysFor } from "@/lib/garment";

export const runtime = "nodejs";

// GET ?before=ISO&imported=1: live items listed before the date (default:
// when the current title/description rules went live). Items imported from
// the eBay app only with imported=1, and never pre-selected. Read-only.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const sp = req.nextUrl.searchParams;
  // ?fix=1: the fix list -- every live item missing a brand or size (imports
  // included), most valuable first, then the oldest.
  // ?fix=measure: live tops/bottoms with no measurements anywhere (round 5).
  if (sp.get("fix") === "measure") {
    const mq = () => auth.supabase.from("drafts")
      .select("id, custom_sku, title, thumbnail_url, ebay_listing_id, ebay_listed_at, imported_from_ebay_at, sold_at, brand, size, item_specifics, suggested_price, item_type, description")
      .eq("user_id", auth.user!.id).not("ebay_listing_id", "is", null).is("sold_at", null).is("lot_parent_id", null)
      .order("ebay_listed_at", { ascending: true });
    const { data, error } = await selectAllRows<MeasureRow>(mq, { maxRows: 5_000 });
    if (error) return NextResponse.json({ error: "Couldn't load your listings." }, { status: 500 });
    const allowed = (t: string | null, title: string | null) => measurementKeysFor(classifyGarment(t, title)).size > 0;
    return NextResponse.json({ items: measureCandidates(data, allowed) }, { headers: { "Cache-Control": "no-store" } });
  }
  if (sp.get("fix") === "1") {
    const fq = () => auth.supabase.from("drafts")
      .select("id, custom_sku, title, thumbnail_url, ebay_listing_id, ebay_listed_at, imported_from_ebay_at, sold_at, brand, size, item_specifics, suggested_price")
      .eq("user_id", auth.user!.id).not("ebay_listing_id", "is", null).is("sold_at", null).is("lot_parent_id", null)
      .order("ebay_listed_at", { ascending: true });
    const { data, error } = await selectAllRows<FixRow>(fq, { maxRows: 5_000 });
    if (error) return NextResponse.json({ error: "Couldn't load your listings." }, { status: 500 });
    return NextResponse.json({ items: fixCandidates(data) }, { headers: { "Cache-Control": "no-store" } });
  }
  const beforeRaw = sp.get("before");
  const before = beforeRaw && Number.isFinite(Date.parse(beforeRaw)) ? new Date(beforeRaw).toISOString() : TITLE_QUALITY_LIVE_AT;
  const includeImported = sp.get("imported") === "1";
  const q = () => {
    let b = auth.supabase.from("drafts")
      .select("id, custom_sku, title, thumbnail_url, ebay_listing_id, ebay_listed_at, imported_from_ebay_at, sold_at")
      .eq("user_id", auth.user!.id).not("ebay_listing_id", "is", null).is("sold_at", null);
    if (!includeImported) b = b.is("imported_from_ebay_at", null);
    return b.order("ebay_listed_at", { ascending: false });
  };
  const { data, error } = await selectAllRows<CandidateRow>(q, { maxRows: 5_000 });
  if (error) return NextResponse.json({ error: "Couldn't load your listings." }, { status: 500 });
  const items = refreshCandidates(data, { before, includeImported });
  return NextResponse.json({ before, defaultBefore: TITLE_QUALITY_LIVE_AT, items }, { headers: { "Cache-Control": "no-store" } });
}
