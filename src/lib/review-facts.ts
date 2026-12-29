// What the review card on /batches shows from the saved draft itself (Dec 23,
// 2026): brand, size, condition, flaws, measurements and photos. Pure.
import { measurementLines, type Aspects, type Measurement } from "@/lib/item-specifics";
import { syncSizeInText } from "@/lib/listing-consistency";
import type { FactResult } from "@/lib/quick-facts";
import type { ReviewItem } from "@/lib/review-queue";

export interface DraftFactsRow {
  title?: string | null;
  brand?: string | null;
  size?: string | null;
  condition?: string | null;
  flaws?: string | null;
  description?: string | null;
  photo_urls?: string[] | null;
  item_specifics?: ({ aspects?: Aspects; measurements?: Measurement[] } & Record<string, unknown>) | null;
  updated_at?: string | null;
}

export type ReviewFacts = Pick<ReviewItem, "brand" | "size" | "condition" | "flaws" | "measurements" | "photos">;

export function factsOfDraft(d: DraftFactsRow): ReviewFacts {
  const lines = measurementLines(Array.isArray(d.item_specifics?.measurements) ? d.item_specifics!.measurements! : []);
  return {
    brand: d.brand ?? null,
    size: d.size ?? null,
    condition: d.condition ?? null,
    flaws: d.flaws || null,
    measurements: lines.length ? `Measurements: ${lines.join(", ")}.` : null,
    ...(Array.isArray(d.photo_urls) && d.photo_urls.length ? { photos: d.photo_urls } : {}),
  };
}

/** The save for a tap-to-fix: only what changed, and only if nobody changed the draft meanwhile. */
export function draftPatchFor(d: DraftFactsRow, next: FactResult): Record<string, unknown> {
  const description = next.size !== (d.size ?? "") ? syncSizeInText(d.description, next.size) : null;
  return {
    ...(next.brand !== (d.brand ?? "") ? { brand: next.brand } : {}),
    ...(next.size !== (d.size ?? "") ? { size: next.size } : {}),
    ...(next.condition !== (d.condition ?? "") ? { condition: next.condition } : {}),
    ...(next.title !== (d.title ?? "") ? { title: next.title } : {}),
    ...(next.vintage !== undefined ? { vintage: next.vintage || null, yearManufactured: next.yearManufactured || null } : {}),
    ...(description ? { description } : {}),
    // A draft with no eBay fields saved stays without (publishing fills them from brand/size).
    ...(d.item_specifics ? { itemSpecifics: { ...d.item_specifics, aspects: next.aspects } } : {}),
    ...(d.updated_at ? { expectedUpdatedAt: d.updated_at } : {}),
  };
}
