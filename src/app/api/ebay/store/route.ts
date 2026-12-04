import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { isMissingRelation } from "@/lib/db-errors";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";

export const runtime = "nodejs";

export async function GET(req: Request) {
  // ?fresh=1: the background sync saw eBay changes -- skip the server cache.
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;

  const connection = await requireEbayConnection(auth);
  if (!connection) {
    // 200, not 502/4xx: apiFetch() (src/lib/api.ts) throws on any non-ok
    // status and discards the parsed body doing so -- this page's own
    // `if (data.error) { setNeedsConnect(...) }` handling never even ran
    // when this was a hard-error status, silently losing the "Connect
    // eBay" prompt. Matches the shape /api/ebay/sales and /api/ebay/ship
    // already use for the exact same condition.
    return NextResponse.json({ error: "eBay not connected.", connect: true, reconnect: false }, { status: 200 });
  }

  return ebayContext.run(connection, async () => {
  try {
    const [activeResult, unsoldResult] = await Promise.all([
      fetchAllOfListType("ActiveList", { force: fresh }),
      fetchAllOfListType("UnsoldList", { force: fresh }),
    ]);

    // Active listings are the ones people depend on day to day — surface a
    // hard error if that call fails. If only Unsold fails, don't block the
    // whole page over it; just report zero ended listings.
    if (isListTypeError(activeResult)) {
      // Same reasoning as the not-connected check above -- keep this a
      // 200 so the structured {error, connect, reconnect} body actually
      // reaches the page instead of apiFetch() throwing it away.
      return NextResponse.json(activeResult, { status: 200 });
    }

    const activeListings = activeResult.items.map((item) => toListing(item, "active"));
    const unsoldListings = isListTypeError(unsoldResult) ? [] : unsoldResult.items.map((item) => toListing(item, "ended"));

    // Join this seller's drafts (RLS-scoped) for the draft id, the item
    // cost they entered and the Best Offer floor -- price cuts never go
    // below cost, and bulk cuts default to never going below the floor.
    const all = [...activeListings, ...unsoldListings];
    const ids = all.map((l) => l.listingId).filter(Boolean);
    const draftInfo = new Map<string, { draftId: string; costBasis: number | null; offerFloor: number | null }>();
    // Draft links/costs in parallel batches (was one batch after another).
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += 200) batches.push(ids.slice(i, i + 200));
    const read = (cols: string) => Promise.all(batches.map((b) => auth.supabase.from("drafts").select(cols).in("ebay_listing_id", b)));
    let results = await read("id, ebay_listing_id, cost_basis, best_offer_floor");
    // Before migration 035 the floor column doesn't exist yet.
    if (results.some((r) => isMissingRelation(r.error, "best_offer_floor"))) results = await read("id, ebay_listing_id, cost_basis");
    const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Number(v));
    for (const { data } of results) {
      for (const d of (data ?? []) as unknown as Array<Record<string, unknown>>) {
        draftInfo.set(d.ebay_listing_id as string, { draftId: d.id as string, costBasis: num(d.cost_basis), offerFloor: num(d.best_offer_floor) });
      }
    }

    return NextResponse.json({
      listings: all.map((l) => {
        const d = draftInfo.get(l.listingId);
        return { ...l, draftId: d?.draftId ?? null, costBasis: d?.costBasis ?? null, offerFloor: d?.offerFloor ?? null };
      }),
      activeTotal: activeResult.total,
      unsoldTotal: isListTypeError(unsoldResult) ? 0 : unsoldResult.total,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
  });
}
