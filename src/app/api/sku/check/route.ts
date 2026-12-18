import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { findLiveSkuHolder } from "@/lib/sku-live";
import { liveSkuText } from "@/lib/sku-live-core";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/sku/check?sku=1792&draftId=<uuid>: is this SKU already on a live
// (or scheduled) eBay listing other than this item? Read-only. Never fails
// loudly: "unknown" means the caller just carries on (publish checks again).
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const sku = (req.nextUrl.searchParams.get("sku") ?? "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 50);
  const draftIdRaw = req.nextUrl.searchParams.get("draftId") ?? "";
  const draftId = UUID_RE.test(draftIdRaw) ? draftIdRaw : null;
  if (!sku) return NextResponse.json({ status: "free" });
  const userId = auth.user.id;
  let listingId: string | null = null;
  if (draftId) {
    const { data } = await auth.supabase.from("drafts").select("ebay_listing_id").eq("id", draftId).eq("user_id", userId).maybeSingle();
    listingId = (data as { ebay_listing_id?: string | null } | null)?.ebay_listing_id ?? null;
  }
  const self = { draftId, listingId };
  const connection = await requireEbayConnection(auth).catch(() => null);
  const r = connection
    ? await ebayContext.run(connection, () => findLiveSkuHolder(auth.supabase, userId, sku, self))
    : await findLiveSkuHolder(auth.supabase, userId, sku, self, { ebay: false });
  if (r.status !== "live") return NextResponse.json(r);
  return NextResponse.json({ ...r, ...liveSkuText(sku, r.holder) });
}
