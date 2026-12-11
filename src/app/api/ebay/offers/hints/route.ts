import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";

export const runtime = "nodejs";

// POST { itemIds: string[] } -> { hints: { [itemId]: { floor, listedAt } } }
// The seller's own saved offer floor and listing date for the Offers page's
// suggested answers. Read-only, own rows only.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { itemIds?: unknown } | null;
  const ids = Array.isArray(b?.itemIds) ? (b!.itemIds as unknown[]).filter((x): x is string => typeof x === "string" && /^\d{6,20}$/.test(x)).slice(0, 200) : [];
  if (!ids.length) return NextResponse.json({ hints: {} });
  const { data, error } = await auth.supabase.from("drafts").select("ebay_listing_id, best_offer_floor, ebay_listed_at").eq("user_id", auth.user.id).in("ebay_listing_id", ids);
  if (error) return NextResponse.json({ hints: {} });
  const hints: Record<string, { floor: number | null; listedAt: string | null }> = {};
  for (const r of data ?? []) {
    const f = Number(r.best_offer_floor);
    hints[String(r.ebay_listing_id)] = { floor: Number.isFinite(f) && f > 0 ? f : null, listedAt: (r.ebay_listed_at as string | null) ?? null };
  }
  return NextResponse.json({ hints });
}
