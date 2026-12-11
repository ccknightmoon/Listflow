import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { fetchFinanceTransactions } from "@/lib/ebay-finances";
import { fetchTraffic } from "@/lib/ebay-traffic";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { selectAllRows } from "@/lib/db-pages";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { estimateFees, insertionFeesPaid, planFromSubscription, trimCandidates, type FeeEstimate, type StorePlan, type TrimCandidate } from "@/lib/listing-fees";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: listing-fee guard (advisor idea 1). Read-only.
// Live count + watchers from eBay, Store plan from eBay's Account API
// (or the plan the seller picked), real insertion fees from Finances, and
// the oldest listings nobody looks at as candidates to end or lot. Ending
// an item is a separate tap that goes through /api/ebay/delist.
export interface ListingFeesBody {
  estimate: FeeEstimate | null;
  /** Where the plan came from: eBay, the seller's pick, or unknown (ask). */
  planSource: "ebay" | "seller" | "unknown";
  detectedPlan: StorePlan | null;
  live: number;
  candidates: TrimCandidate[];
  views: boolean;
  note?: string;
}

type Base = Omit<ListingFeesBody, "estimate" | "planSource"> & { paid: number | null };
const cache = new Map<string, { at: number; base: Base }>();
const TTL = 30 * 60_000;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const refresh = new URL(req.url).searchParams.get("refresh") === "1";
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first." }, { status: 400 });

  // The seller's pick is read fresh every time (it changes from this panel).
  const { data: st } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  const picked = parseSpeedSettings((st as { speed_settings?: unknown } | null)?.speed_settings ?? null).storePlan;

  const hit = cache.get(userId);
  let base: Base | null = !refresh && hit && Date.now() - hit.at < TTL ? hit.base : null;
  if (!base) {
    const end = Date.now();
    const canTraffic = hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.analytics);
    const [active, sub, fin, traffic, drafts] = await Promise.all([
      ebayContext.run(connection, () => fetchAllOfListType("ActiveList")),
      ebayContext.run(connection, () => inventoryRequest("GET", "/sell/account/v1/subscription", undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" })).catch(() => null),
      ebayContext.run(connection, () => fetchFinanceTransactions(end - 30 * 86_400_000, end)).catch(() => null),
      canTraffic ? ebayContext.run(connection, () => fetchTraffic()).catch(() => ({ rows: [], error: "x" })) : Promise.resolve({ rows: [], error: "scope" }),
      selectAllRows<Record<string, unknown>>(() => auth.supabase.from("drafts").select("id, ebay_listing_id").eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null), { maxRows: 20_000 }),
    ]);
    if (isListTypeError(active)) return NextResponse.json({ error: "Couldn't read your live listings from eBay. Try again in a minute." }, { status: 502 });
    const listings = active.items.map((x) => toListing(x, "active"));
    const draftOf = new Map(drafts.data.map((d) => [String(d.ebay_listing_id), String(d.id)]));
    const hasViews = !("error" in traffic && traffic.error);
    const viewsOf = new Map(traffic.rows.map((r) => [r.listingId, r.views]));
    const detected = sub && sub.status >= 200 && sub.status < 300 ? planFromSubscription(sub.data) : null;
    const candidates = trimCandidates(listings.map((l) => ({
      listingId: l.listingId,
      draftId: draftOf.get(l.listingId) ?? null,
      title: l.title,
      price: l.price ?? 0,
      listedAt: l.startTime,
      views: hasViews ? viewsOf.get(l.listingId) ?? 0 : null,
      watchers: l.watchCount,
    })));
    base = {
      detectedPlan: detected,
      live: Math.max(active.total, listings.length),
      candidates,
      views: hasViews,
      paid: fin ? insertionFeesPaid(fin.ledger, end - 30 * 86_400_000, end) : null,
      ...(fin ? {} : { note: "Couldn't read eBay's fee history just now." }),
    };
    cache.set(userId, { at: Date.now(), base });
  }
  const { paid, ...rest } = base;
  const plan: StorePlan | null = picked ?? base.detectedPlan;
  const body: ListingFeesBody = {
    ...rest,
    planSource: picked ? "seller" : base.detectedPlan ? "ebay" : "unknown",
    estimate: plan ? estimateFees(plan, base.live, paid) : null,
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
