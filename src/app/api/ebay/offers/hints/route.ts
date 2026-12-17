import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { feePercentFor } from "@/lib/sales-feed-server";
import { loadCompSales } from "@/lib/offer-comps-server";
import { offerComps, type OfferComps } from "@/lib/offer-comps";

export const runtime = "nodejs";
export const maxDuration = 60;

export interface OfferHint {
  floor: number | null;
  listedAt: string | null;
  cost: number | null;
  watchers: number | null;
  /** Own past sales like this item (offer advisor); null when they couldn't be read. */
  comps: OfferComps | null;
}

// POST { itemIds: string[], titles?: { [itemId]: title } }
//   -> { hints: { [itemId]: OfferHint }, feePercent }
// The seller's own numbers for the Offers page: saved floor, listing date,
// cost, watchers and the comparison with their OWN past sales (strict rules
// in src/lib/offer-comps.ts; never other sellers' eBay prices). Read-only.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const b = (await req.json().catch(() => null)) as { itemIds?: unknown; titles?: unknown } | null;
  const ids = Array.isArray(b?.itemIds) ? (b!.itemIds as unknown[]).filter((x): x is string => typeof x === "string" && /^\d{6,20}$/.test(x)).slice(0, 200) : [];
  const titles = b?.titles && typeof b.titles === "object" ? (b.titles as Record<string, unknown>) : {};
  if (!ids.length) return NextResponse.json({ hints: {} });

  const { data, error } = await auth.supabase.from("drafts").select("ebay_listing_id, best_offer_floor, ebay_listed_at, cost_basis, title, brand, item_type, size, condition").eq("user_id", userId).in("ebay_listing_id", ids);
  const rows = new Map<string, Record<string, unknown>>();
  if (!error) for (const r of data ?? []) rows.set(String(r.ebay_listing_id), r as Record<string, unknown>);

  const connection = await requireEbayConnection(auth).catch(() => null);
  const [sales, active, feePercent] = await Promise.all([
    connection ? loadCompSales(auth.supabase as never, userId, connection).catch(() => null) : Promise.resolve(null),
    connection ? ebayContext.run(connection, () => fetchAllOfListType("ActiveList")).catch(() => null) : Promise.resolve(null),
    feePercentFor(auth.supabase, userId).catch(() => null),
  ]);
  const watchersOf = new Map<string, number | null>();
  if (active && !isListTypeError(active)) for (const x of active.items) { const l = toListing(x, "active"); watchersOf.set(l.listingId, l.watchCount); }

  const hints: Record<string, OfferHint> = {};
  for (const id of ids) {
    const r = rows.get(id);
    const f = Number(r?.best_offer_floor), c = Number(r?.cost_basis);
    const title = String(r?.title ?? (typeof titles[id] === "string" ? titles[id] : "") ?? "");
    hints[id] = {
      floor: Number.isFinite(f) && f > 0 ? f : null,
      listedAt: (r?.ebay_listed_at as string | null) ?? null,
      cost: Number.isFinite(c) && c > 0 ? c : null,
      watchers: watchersOf.get(id) ?? null,
      comps: sales && title
        ? trim(offerComps({ itemId: id, title, brand: (r?.brand as string) ?? null, itemType: (r?.item_type as string) ?? null, size: (r?.size as string) ?? null, condition: (r?.condition as string) ?? null }, sales))
        : null,
    };
  }
  return NextResponse.json({ hints, feePercent });
}

/** Keep the reply small: at most 40 sales behind the tap. */
function trim(c: OfferComps): OfferComps {
  return { ...c, matches: c.matches.slice(0, 40) };
}
