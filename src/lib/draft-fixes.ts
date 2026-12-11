// What a draft still needs before it can list, in short words ("photo",
// "price", ...). Same rules as listing (getListingReadiness). Shared by the
// Drafts screen and the daily "List these drafts?" request.
import { getListingReadiness } from "@/lib/listing-readiness";

export interface DraftForFixes {
  title: string | null;
  suggested_price: number | string | null;
  condition: string | null;
  thumbnail_url: string | null;
  photo_urls: string[] | null;
  brand?: string | null;
  description?: string | null;
  authenticity_checked?: boolean | null;
}

export function draftFixes(d: DraftForFixes): string[] {
  const r = getListingReadiness({
    photoCount: d.photo_urls?.length || (d.thumbnail_url ? 1 : 0),
    title: d.title, price: d.suggested_price == null ? null : Number(d.suggested_price), condition: d.condition, shippingMode: "calculated",
    brand: d.brand ?? null, description: d.description ?? null, authenticityChecked: d.authenticity_checked === true,
  });
  const word = (b: string) => /80 characters/.test(b) ? "shorter title" : /24 photos/.test(b) ? "fewer photos" : /photo/i.test(b) ? "photo" : /genuine/i.test(b) ? "genuine check" : /brand names/i.test(b) ? "brand names" : /price/i.test(b) ? "price" : /title/i.test(b) ? "title" : /condition/i.test(b) ? "condition" : "details";
  return [...new Set(r.blockers.map(word))];
}
