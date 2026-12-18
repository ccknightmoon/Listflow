import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, xmlFind } from "@/lib/ebay-listings";
import { decodeEntities } from "@/lib/html-entities";
import { tradingRequest, isValidEbayItemId } from "@/lib/ebay-inventory";
import { parseTradingResponse } from "@/lib/trading-listing";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { parseScheduleAt, rescheduleXml, startNowXml } from "@/lib/schedule-time";

export const runtime = "nodejs";

// Scheduled listings on eBay (GetMyeBaySelling ScheduledList): ones made
// with "Finish on eBay" and ones scheduled in the eBay app, so they can be
// finished in either place. Also keeps drafts.ebay_scheduled_for (Home's
// Scheduled card) the same as eBay's list.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 200 });
  return ebayContext.run(connection, async () => {
    try {
      const r = await fetchAllOfListType("ScheduledList", { force: true });
      if (isListTypeError(r)) return NextResponse.json(r, { status: 200 });
      const items = r.items.map((it) => ({
        listingId: xmlFind(it, "ItemID"),
        title: decodeEntities(xmlFind(it, "Title")) || "Untitled",
        price: parseFloat(xmlFind(it, "CurrentPrice") || xmlFind(it, "StartPrice")) || null,
        thumbnail: xmlFind(it, "GalleryURL") || null,
        startTime: xmlFind(it, "StartTime") || null,
        ebaySku: xmlFind(it, "SKU") || null,
      })).filter((x) => x.listingId);
      const ids = new Set(items.map((i) => i.listingId));
      const userId = auth.user!.id;
      // Listflow's drafts for these, plus any draft Listflow still thinks is
      // scheduled (started early or cancelled in the eBay app).
      const { data } = await auth.supabase
        .from("drafts")
        .select("id, ebay_listing_id, custom_sku, ebay_scheduled_for")
        .eq("user_id", userId)
        .not("ebay_listing_id", "is", null)
        .or(`ebay_scheduled_for.gt.${new Date().toISOString()},ebay_listing_id.in.(${[...ids].slice(0, 300).join(",") || "0"})`);
      const byListing = new Map<string, { id: string; sku: string | null; at: string | null }>();
      const fix: Promise<unknown>[] = [];
      // A page that failed to load is skipped by fetchAllOfListType: only
      // clear Listflow's time when eBay's list really is all there.
      const complete = r.items.length >= r.total;
      for (const d of (data ?? []) as Array<{ id: string; ebay_listing_id: string; custom_sku: string | null; ebay_scheduled_for: string | null }>) {
        const lid = String(d.ebay_listing_id);
        byListing.set(lid, { id: d.id, sku: d.custom_sku, at: d.ebay_scheduled_for });
        const onEbay = items.find((i) => i.listingId === lid);
        // eBay's list is complete here (all pages, fresh), so it wins: keep
        // Listflow's go-live time the same as eBay's (it can be a few
        // seconds off, eBay KB 1473), and clear it when eBay no longer has
        // the item scheduled. Home's count reads this column.
        if (!complete && !onEbay) continue;
        const want = onEbay?.startTime ?? null;
        const have = d.ebay_scheduled_for;
        const same = want && have ? Math.abs(Date.parse(want) - Date.parse(have)) < 1000 : want === have;
        if (!same) fix.push(Promise.resolve(auth.supabase.from("drafts").update({ ebay_scheduled_for: want }).eq("id", d.id).eq("user_id", userId)).catch(() => null));
      }
      await Promise.all(fix);
      const out = items.map(({ ebaySku, ...i }) => {
        const d = byListing.get(i.listingId);
        return { ...i, draftId: d?.id ?? null, sku: d ? d.sku : ebaySku };
      });
      return NextResponse.json({ items: out }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  });
}

// Change when a scheduled listing goes live (only before it starts).
export async function PATCH(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  let body: { listingId?: unknown; scheduleAt?: unknown; startNow?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }); }
  const listingId = typeof body.listingId === "string" ? body.listingId : "";
  if (!isValidEbayItemId(listingId)) return NextResponse.json({ error: "Invalid eBay listing ID" }, { status: 400 });
  if (body.startNow === true) {
    // "List now": drop the start time so it goes live right away.
    const connection = await requireEbayConnection(auth);
    if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 200 });
    invalidateListingsAround(auth.user.id);
    return ebayContext.run(connection, async () => {
      try {
        const r = parseTradingResponse((await tradingRequest("ReviseFixedPriceItem", startNowXml(listingId))).body);
        if (!r.ok) {
          const e = r.errors[0];
          return NextResponse.json({ error: decodeEntities(e?.long || e?.short || "eBay didn't start it.") }, { status: 400 });
        }
        await auth.supabase.from("drafts").update({ ebay_scheduled_for: null }).eq("ebay_listing_id", listingId).eq("user_id", auth.user!.id);
        return NextResponse.json({ success: true, live: true });
      } catch (err) {
        return NextResponse.json({ error: (err as Error).message }, { status: 500 });
      }
    });
  }
  const at = parseScheduleAt(body.scheduleAt);
  if (!at) return NextResponse.json({ error: "Pick a time." }, { status: 400 });
  if (!at.ok) return NextResponse.json({ error: at.error }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 200 });
  invalidateListingsAround(auth.user.id);
  return ebayContext.run(connection, async () => {
    try {
      const r = parseTradingResponse((await tradingRequest("ReviseFixedPriceItem", rescheduleXml(listingId, at.iso))).body);
      if (!r.ok) {
        const e = r.errors[0];
        return NextResponse.json({ error: decodeEntities(e?.long || e?.short || "eBay didn't accept the new time.") }, { status: 400 });
      }
      await auth.supabase.from("drafts").update({ ebay_scheduled_for: at.iso }).eq("ebay_listing_id", listingId).eq("user_id", auth.user!.id);
      return NextResponse.json({ success: true, scheduledFor: at.iso });
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  });
}
