import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { loadOwnSales } from "@/lib/own-sales-server";
import { selectAllRows } from "@/lib/db-pages";
import { coachFlags, underpricedFlags, type CoachItem } from "@/lib/pricing-coach";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET: live items priced well above the seller's own sold history (read-only;
// nothing is changed — the Business → Pricing coach list offers one-tap Adjust).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ flags: [], reason: "Connect eBay first." });
  const [own, live] = await Promise.all([
    loadOwnSales(auth.supabase, auth.user.id, connection, { includeOlder: true }),
    selectAllRows<Record<string, unknown>>(() => auth.supabase.from("drafts").select("id, ebay_listing_id, title, suggested_price, brand, item_type, size, best_offer_floor, cost_basis, ebay_listed_at").eq("user_id", auth.user!.id).not("ebay_listing_id", "is", null).is("sold_at", null), { maxRows: 20_000 }),
  ]);
  const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const items: CoachItem[] = live.data.map((d) => ({
    listingId: String(d.ebay_listing_id), draftId: String(d.id), title: String(d.title ?? ""), price: num(d.suggested_price) ?? 0,
    brand: (d.brand as string) ?? null, itemType: (d.item_type as string) ?? null, size: (d.size as string) ?? null,
    floor: num(d.best_offer_floor), cost: num(d.cost_basis), listedAt: (d.ebay_listed_at as string) ?? null,
  }));
  return NextResponse.json({ flags: coachFlags(items, own.sales), under: underpricedFlags(items, own.sales), checked: items.length, sales: own.sales.length, ...(own.error ? { warning: own.error } : {}) }, { headers: { "Cache-Control": "no-store" } });
}
