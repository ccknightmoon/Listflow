import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/input-validation";

export const runtime = "nodejs";

// GET /api/drafts/status?ids=a,b,c
// Server truth for drafts a device remembers (Batch upload's recovered
// batch): which are still drafts, which are on eBay, which are gone. A
// "continue where you left off" prompt is built only from this, never from
// what the phone kept.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const ids = [...new Set((new URL(req.url).searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter(isUuid))].slice(0, 200);
  if (ids.length === 0) return NextResponse.json({ items: [] }, { headers: { "Cache-Control": "no-store" } });
  const { data, error } = await auth.supabase.from("drafts").select("id, ebay_listing_id, updated_at").eq("user_id", auth.user.id).in("id", ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const found = new Map(((data ?? []) as { id: string; ebay_listing_id: string | null; updated_at: string | null }[]).map((r) => [r.id, r]));
  const items = ids.map((id) => {
    const r = found.get(id);
    return {
      id,
      exists: !!r,
      ebayListingId: r?.ebay_listing_id ? String(r.ebay_listing_id) : null,
      // Version for the recovered batch's saves (expectedUpdatedAt).
      updatedAt: r?.updated_at ?? null,
    };
  });
  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}
