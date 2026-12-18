import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { byStartTime, scheduledSummary, type ScheduledRow } from "@/lib/scheduled-list";

export const runtime = "nodejs";

// GET /api/scheduled: listings waiting to go live, from Listflow's own drafts
// (no eBay call, instant). Feeds the Home card and paints the Scheduled
// screen before eBay's own list arrives (/api/ebay/scheduled).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { data, error } = await auth.supabase
    .from("drafts")
    .select("id, ebay_listing_id, custom_sku, title, thumbnail_url, suggested_price, ebay_scheduled_for")
    .eq("user_id", auth.user.id)
    .not("ebay_listing_id", "is", null)
    .gt("ebay_scheduled_for", new Date().toISOString())
    .is("sold_at", null)
    .order("ebay_scheduled_for", { ascending: true })
    .limit(500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const items: ScheduledRow[] = byStartTime(((data ?? []) as Array<Record<string, unknown>>).map((d) => ({
    listingId: String(d.ebay_listing_id),
    draftId: d.id as string,
    sku: (d.custom_sku as string | null) ?? null,
    title: ((d.title as string | null) ?? "").trim() || "Untitled",
    thumbnail: (d.thumbnail_url as string | null) ?? null,
    price: d.suggested_price == null ? null : Number(d.suggested_price),
    startTime: (d.ebay_scheduled_for as string | null) ?? null,
  })));
  return NextResponse.json({ items, ...scheduledSummary(items) }, { headers: { "Cache-Control": "no-store" } });
}
