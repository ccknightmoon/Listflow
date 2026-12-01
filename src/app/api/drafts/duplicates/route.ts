import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { selectAllRows } from "@/lib/db-pages";
import { findDuplicates, type DupRow } from "@/lib/duplicates";

export const runtime = "nodejs";

// POST /api/drafts/duplicates {title, brand, size, photoHash?, excludeId?}
// Read-only: does this item look like one already in Listflow (drafts, live,
// sold, eBay-app imports)? Returns up to 3 matches; the caller only warns.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : null);
  const hash = typeof b.photoHash === "string" && /^[0-9a-f]{16}$/.test(b.photoHash) ? b.photoHash : null;
  const title = str(b.title);
  if (!hash && !title) return NextResponse.json({ matches: [] });
  let cols = "id, title, brand, size, photo_hash, ebay_listing_id, sold_at, custom_sku, thumbnail_url";
  let { data, error } = await selectAllRows<DupRow>(() => auth.supabase.from("drafts").select(cols).eq("user_id", auth.user!.id), { maxRows: 20_000 });
  if (error && /photo_hash/.test(error.message)) {
    // migration 053 not applied: title/brand/size only
    cols = "id, title, brand, size, ebay_listing_id, sold_at, custom_sku, thumbnail_url";
    ({ data, error } = await selectAllRows<DupRow>(() => auth.supabase.from("drafts").select(cols).eq("user_id", auth.user!.id), { maxRows: 20_000 }));
  }
  if (error) return NextResponse.json({ matches: [], unavailable: true });
  const excludeId = typeof b.excludeId === "string" ? b.excludeId : null;
  const matches = findDuplicates({ title, brand: str(b.brand), size: str(b.size), photoHash: hash }, data.map((r) => ({ ...r, photo_hash: r.photo_hash ?? null })), excludeId);
  return NextResponse.json({ matches }, { headers: { "Cache-Control": "no-store" } });
}
