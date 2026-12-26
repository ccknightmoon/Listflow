// One price lookup for an item, shared by POST /api/pricing/suggest and
// POST /api/analyze-batch (speed review, Dec 18, 2026: the price now comes
// back with the AI answer, so the card and its first save already carry it).
// Own sold history, the seller's own listings (house) and eBay comps are
// looked up side by side; decidePrice picks.
import type { SupabaseClient } from "@supabase/supabase-js";
import { computePriceSuggestion, type PriceInput } from "@/lib/pricing-suggest";
import type { PriceSuggestion } from "@/lib/pricing";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { cachedOwnSales } from "@/lib/own-sales-cache";
import { ownSalesSummary, type OwnSummary } from "@/lib/own-sales-pricing";
import { decidePrice, type AutopilotPrice, type HouseInput } from "@/lib/price-autopilot";
import type { HouseQuery } from "@/lib/house-prices";
import { houseInput } from "@/lib/house-prices-server";
import { fetchOwnPhotoBase64 } from "@/lib/own-photo-fetch";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export type PriceLookupDeps = {
  comps: (input: PriceInput) => Promise<PriceSuggestion>;
  own: (q: { title: string; brand: string; itemType: string; size: string }) => Promise<OwnSummary | null>;
  house: (q: HouseQuery) => Promise<HouseInput | null>;
  /** Reads this seller's own uploaded photo as base64 (never any other link). */
  photo?: (url: string) => Promise<string | undefined>;
};

/** `imageUrl`: the uploaded photo's link, when the phone no longer holds the picture (big batches). */
export type PriceLookupInput = PriceInput & { imageUrl?: string };

export function defaultPriceDeps(db: SupabaseClient, userId: string, connection: EbayConnectionContext | null): PriceLookupDeps {
  return {
    comps: computePriceSuggestion,
    own: async (q) => {
      if (!connection) return null;
      const sales = await cachedOwnSales(db, userId, connection);
      return ownSalesSummary(q, sales);
    },
    house: (q) => houseInput(db, userId, q),
    photo: (url) => fetchOwnPhotoBase64(url, userId),
  };
}

/**
 * Own history + house + comps, side by side. Throws when there is no price
 * data at all (the caller falls back to the built-in estimate).
 */
export async function lookupPrice(input: PriceLookupInput, deps: PriceLookupDeps): Promise<AutopilotPrice> {
  const q = { title: str(input.title, 200), brand: str(input.brand, 80), itemType: str(input.itemType, 80), size: str(input.size, 40) };
  const { imageUrl, ...rest } = input;
  const wantPhoto = !rest.image && typeof imageUrl === "string" && imageUrl.length > 0 && imageUrl.length < 2000;
  const compsWithPhoto = async () => {
    const image = wantPhoto ? await deps.photo?.(imageUrl).catch(() => undefined) : rest.image;
    return deps.comps({ ...rest, ...(image ? { image } : {}) });
  };
  const [comps, own, house] = await Promise.all([
    compsWithPhoto().catch(() => null),
    deps.own(q).catch(() => null),
    deps.house({ ...q, condition: str(input.condition, 40) }).catch(() => null),
  ]);
  if (!comps && !own && !house?.similar && !house?.kind) throw new Error("No price data right now.");
  return decidePrice(comps, own, house);
}

/** The price input for an AI answer (same fields the browser sends). */
export function priceInputFor(
  result: { suggestedTitle?: unknown; brand?: unknown; condition?: unknown; itemType?: unknown; size?: unknown },
  hint: { image?: string; imageUrl?: string; isHeavy?: boolean } = {},
): PriceLookupInput {
  return {
    title: str(result.suggestedTitle, 200),
    brand: str(result.brand, 80),
    condition: str(result.condition, 40) as PriceInput["condition"],
    itemType: str(result.itemType, 80),
    size: str(result.size, 40),
    shippingMode: "calculated",
    ...(typeof hint.image === "string" && hint.image.length > 0 && hint.image.length < 3_000_000 ? { image: hint.image } : {}),
    ...(typeof hint.imageUrl === "string" ? { imageUrl: hint.imageUrl } : {}),
    ...(typeof hint.isHeavy === "boolean" ? { isHeavy: hint.isHeavy } : {}),
  } as PriceLookupInput;
}
