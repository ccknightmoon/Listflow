import { NextResponse } from "next/server";
import { tradingRequest } from "@/lib/ebay-inventory";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchUnshippedOrders, type UnshippedOrder } from "@/lib/ebay-ship-orders";
import { locationFor, storageFromRow, STORAGE_DEFAULTS, compareSku } from "@/lib/storage-locations";
import { lotPieces } from "@/lib/lots-server";

export const runtime = "nodejs";
// Always ask eBay: an order must drop off the moment it ships.
export const dynamic = "force-dynamic";

function xmlFind(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
  return m?.[1]?.trim() ?? "";
}

// Same limitation documented in /api/ebay/sales/route.ts: GetSellerTransactions'
// nested <Item> block never includes PictureDetails/GalleryURL no matter the
// DetailLevel, so a thumbnail for a paid-but-unshipped item can only come from
// this app's own Supabase record (if it was listed through this app) or a
// follow-up GetItem call per ItemID (for items listed manually on eBay, or
// listed before this app tracked photos). GetItem is only attempted for
// whatever's left after the Supabase pass.
function makeGetItemXml(itemId: string) {
  return `<?xml version="1.0" encoding="utf-8"?><GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ItemID>${itemId}</ItemID><DetailLevel>ReturnAll</DetailLevel></GetItemRequest>`;
}

const EBAY_ITEM_ID_RE = /^\d{6,15}$/;
const GALLERY_LOOKUP_CONCURRENCY = 5;
// This page only ever shows paid-but-unshipped items (a small, naturally
// bounded list), but cap it anyway for the same reason sales/route.ts does -
// no unbounded number of eBay calls on one page load.
const GALLERY_LOOKUP_MAX = 60;

async function fetchGalleryUrl(itemId: string): Promise<string | null> {
  if (!EBAY_ITEM_ID_RE.test(itemId)) return null;
  try {
    const { body } = await tradingRequest("GetItem", makeGetItemXml(itemId));
    if (!body.includes("<Ack>Success</Ack>") && !body.includes("<Ack>Warning</Ack>")) {
      return null;
    }
    const pictureDetails = xmlFind(body, "PictureDetails");
    // Listings created through eBay's REST Inventory API (how this app
    // lists items) don't populate the classic single GalleryURL field on
    // GetItem's response — instead PictureDetails carries a list of
    // <PictureURL> entries. Confirmed against real production data: every
    // lookup that came up empty had a populated PictureURL list right next
    // to the missing GalleryURL. Try GalleryURL first (still correct for
    // older/manually-listed items that do use it), then fall back to the
    // first PictureURL.
    const gallery =
      xmlFind(pictureDetails, "GalleryURL") ||
      xmlFind(pictureDetails, "PictureURL") ||
      xmlFind(body, "GalleryURL") ||
      null;
    return gallery;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { supabase } = auth;

  const connection = await requireEbayConnection(auth);
  if (!connection) {
    return NextResponse.json({ error: "eBay not connected.", items: [], count: 0, connect: true, reconnect: false }, { status: 200 });
  }

  return ebayContext.run(connection, async () => {
  try {

  // Same escape hatch as /api/ebay/sales' own "thumbnails=0": the
  // Dashboard's hero tile calls this route only for `count` and never
  // renders a single item/thumbnail from the response, but was still
  // paying for the Supabase lookup below AND its up-to-60-GetItem-call
  // fallback loop (real eBay round trips) on every dashboard load. The
  // Ship page itself calls this with no query string, so it's unaffected.
  const { searchParams } = new URL(req.url);
  const includeThumbnails = searchParams.get("thumbnails") !== "0";

  // Core "fetch transactions, keep only paid-but-unshipped" logic now
  // lives in src/lib/ebay-ship-orders.ts, shared with the daily-digest
  // cron -- this route layers thumbnail lookups (below) on top, which the
  // cron (count-only) has no need for.
  const fetchResult = await fetchUnshippedOrders();
  if (fetchResult.error) {
    return NextResponse.json(
      { error: fetchResult.error, items: [], count: 0, connect: fetchResult.connect ?? false, reconnect: fetchResult.reconnect ?? false },
      { status: 200 }
    );
  }

  const items: (UnshippedOrder & { thumbnail: string | null })[] = fetchResult.items.map((item) => ({ ...item, thumbnail: null }));

  // Look up thumbnails from Supabase first (instant, no extra eBay calls -
  // covers every item that was actually listed through this app).
  if (includeThumbnails && items.length > 0) {
    const listingIds = items.map((i) => i.listingId).filter(Boolean);
    const { data: drafts } = await supabase
      .from("drafts")
      .select("ebay_listing_id, thumbnail_url")
      .in("ebay_listing_id", listingIds);

    if (drafts?.length) {
      const thumbMap = new Map(drafts.map((d) => [d.ebay_listing_id as string, d.thumbnail_url as string | null]));
      for (const item of items) {
        item.thumbnail = thumbMap.get(item.listingId) ?? item.galleryUrl;
      }
    } else {
      for (const item of items) {
        item.thumbnail = item.galleryUrl;
      }
    }

    // Whatever's still missing a thumbnail (no Supabase record, and
    // GalleryURL essentially never comes back from GetSellerTransactions
    // itself - see fetchGalleryUrl's comment above) gets one GetItem call
    // each, a few at a time, so items listed manually on eBay (or listed
    // before this app tracked photos) still show a real photo instead of
    // the generic placeholder icon.
    const needsLookup = items.filter((i) => !i.thumbnail && i.listingId).slice(0, GALLERY_LOOKUP_MAX);
    if (needsLookup.length > 0) {
      const uniqueIds = [...new Set(needsLookup.map((i) => i.listingId))];
      const galleryMap = new Map<string, string | null>();
      let cursor = 0;
      async function worker() {
        while (cursor < uniqueIds.length) {
          const id = uniqueIds[cursor++];
          galleryMap.set(id, await fetchGalleryUrl(id));
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(GALLERY_LOOKUP_CONCURRENCY, uniqueIds.length) }, () => worker())
      );
      for (const item of items) {
        if (!item.thumbnail) item.thumbnail = galleryMap.get(item.listingId) ?? null;
      }
    }
  }

  // Pick list (Phase 1): SKU + storage location from the item's draft and
  // the seller's "Storage & pick list" setting (OFF by default -> no
  // location, sorted by SKU). Own queries so a database without migration
  // 041 (no bin_location / storage_settings) still works.
  const { data: st, error: stErr } = await supabase.from("app_settings").select("storage_settings").maybeSingle();
  const storage = stErr ? STORAGE_DEFAULTS : storageFromRow((st as { storage_settings?: unknown } | null)?.storage_settings);
  const picked: (typeof items[number] & { location: string | null; sku: string | null; draftId: string | null; crosslistedOn: string[] })[] =
    items.map((i) => ({ ...i, location: null, sku: null, draftId: null, crosslistedOn: [] }));
  if (includeThumbnails && picked.length > 0) {
    const ids = [...new Set(picked.map((i) => i.listingId).filter(Boolean))];
    let rows: Array<Record<string, unknown>> | null = null;
    const withAll = await supabase.from("drafts").select("id, ebay_listing_id, custom_sku, bin_location, crosslisted_on").in("ebay_listing_id", ids);
    const withBin = withAll.error ? await supabase.from("drafts").select("id, ebay_listing_id, custom_sku, bin_location").in("ebay_listing_id", ids) : withAll;
    if (!withBin.error) rows = withBin.data;
    else {
      const noBin = await supabase.from("drafts").select("id, ebay_listing_id, custom_sku").in("ebay_listing_id", ids);
      rows = noBin.error ? null : noBin.data;
    }
    const byListing = new Map((rows ?? []).map((r) => [String(r.ebay_listing_id), r]));
    for (const it of picked) {
      const r = byListing.get(it.listingId);
      if (r) {
        it.draftId = (r.id as string) ?? null;
        it.sku = (r.custom_sku as string | null) ?? null;
        it.crosslistedOn = Array.isArray(r.crosslisted_on) ? (r.crosslisted_on as string[]) : [];
      }
      it.location = locationFor({ sku: it.sku, location: (r?.bin_location as string | null | undefined) ?? null }, storage);
    }
    // A sold lot: every piece's SKU + where it is, so nothing is missed when packing.
    const draftIds = picked.map((i) => i.draftId).filter((x): x is string => !!x);
    if (draftIds.length) {
      const pieces = await lotPieces(supabase as never, auth.user.id, draftIds);
      for (const it of picked) {
        const list = it.draftId ? pieces[it.draftId] : undefined;
        if (list?.length) {
          (it as typeof it & { lotPieces?: unknown }).lotPieces = list
            .map((p) => ({ sku: p.sku, title: p.title, location: locationFor({ sku: p.sku, location: p.bin }, storage) }))
            .sort((a, b) => compareSku(a.sku, b.sku));
        }
      }
    }
  }

  return NextResponse.json({ items: picked, count: picked.length, storage: { enabled: storage.enabled, mode: storage.mode } }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[api/ebay/ship] failed:", err);
    return NextResponse.json({ error: (err as Error).message, items: [], count: 0 }, { status: 500 });
  }
  });
}
