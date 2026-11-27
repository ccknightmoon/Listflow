import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { selectAllRows } from "@/lib/db-pages";

export const runtime = "nodejs";

type Row = { id: string; title: string | null; suggested_price: number | null; thumbnail_url: string | null; ebay_listing_id: string; created_at: string | null; custom_sku: string | null; imported_from_ebay_at?: string | null };

// Every Listflow draft that's linked to an eBay listing (paged: a big
// imported store has more than one response's 1,000 rows).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;

  try {
    const base = "id, title, suggested_price, thumbnail_url, ebay_listing_id, created_at, custom_sku";
    const q = (cols: string) => () => auth.supabase.from("drafts").select(cols).eq("user_id", auth.user.id).not("ebay_listing_id", "is", null);
    let r = await selectAllRows<Row>(q(`${base}, imported_from_ebay_at`));
    // Before migration 049 the import column doesn't exist yet.
    if (r.error && /imported_from_ebay_at/.test(r.error.message)) r = await selectAllRows<Row>(q(base));
    if (r.error) throw new Error(r.error.message);
    const drafts = [...r.data].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));

    const listings = drafts.map((d) => {
      const hex = d.id.replace(/-/g, "");
      const shortId = hex.slice(0, 8);
      return {
        draftId: d.id,
        sku: d.custom_sku ?? shortId,
        status: "PUBLISHED",
        listingId: d.ebay_listing_id,
        price: d.suggested_price?.toString() ?? null,
        title: d.title ?? d.id,
        thumbnail: d.thumbnail_url ?? null,
        startTime: d.created_at ?? null,
        importedAt: d.imported_from_ebay_at ?? null,
      };
    });

    return NextResponse.json({ listings });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
