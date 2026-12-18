// Draft row building/validation shared by POST /api/drafts and the
// background queue worker (Volume Phase 3).
import { draftFieldsError } from "@/lib/input-validation";
import { isPrivatePhotoRef } from "@/lib/private-photos";
import { sanitizeStoredSpecifics, isMissingColumnError } from "@/lib/item-specifics";
import { isValidCostBasis } from "@/lib/profit";
import { storedFloorError } from "@/lib/offer-floor";

function isValidShippingCost(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function isValidStoreCategoryId(value: unknown): value is string | null {
  return value === null || value === undefined || (typeof value === "string" && /^\d+$/.test(value));
}
function isValidShippingMode(value: unknown): value is "free" | "calculated" | "buyer_pays" {
  return value === "free" || value === "calculated" || value === "buyer_pays";
}
export function normalizeCustomSku(value: unknown): string | null {
  if (typeof value !== "string") return value == null ? null : String(value);
  const sku = value.trim();
  return sku || null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON body from the client
type Body = Record<string, any>;

/** Error message for an invalid create body, or null when it's fine. */
export function draftBodyError(body: Body): string | null {
  const fields = draftFieldsError(body);
  if (fields) return fields;
  if (!isValidStoreCategoryId(body.storeCategoryId)) {
    return "Invalid store category ID.";
  }
  if (body.costBasis !== undefined && body.costBasis !== null && !isValidCostBasis(body.costBasis)) {
    return "costBasis must be a non-negative number, or null.";
  }
  if (body.isHeavy !== undefined && typeof body.isHeavy !== "boolean") {
    return "isHeavy must be a boolean.";
  }
  if (body.shippingCost !== undefined && body.shippingCost !== null && !isValidShippingCost(body.shippingCost)) {
    return "shippingCost must be a non-negative number, or null.";
  }
  if (body.shippingMode !== undefined && !isValidShippingMode(body.shippingMode)) {
    return "shippingMode must be 'free', 'calculated', or 'buyer_pays'.";
  }
  if (body.bestOfferFloor !== undefined && body.bestOfferFloor !== null) {
    const floorErr = storedFloorError(body.suggestedPrice, body.bestOfferFloor);
    if (floorErr) return floorErr;
  }
  const pkgErr = packageOverrideError(body.packageOverride);
  if (pkgErr) return pkgErr;
  const photoErr = photoExtrasError(body.photoHash, body.photoOriginals);
  if (photoErr) return photoErr;

  return null;
}

/** The suggested price before edits: body.aiPrice, else the first saved price. */
export function aiPriceOf(body: Body): number | null {
  const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 && v < 100_000;
  if (ok(body.aiPrice)) return Math.round(body.aiPrice * 100) / 100;
  if (ok(body.suggestedPrice)) return Math.round(body.suggestedPrice * 100) / 100;
  return null;
}

/**
 * A real price suggestion in a save (not the "estimate" placeholder), as the
 * columns to fill when the draft only has the placeholder. null = none.
 */
export function aiPriceFill(body: Body): { ai_price: number; ai_price_source: string } | null {
  const src = typeof body.aiPriceSource === "string" ? body.aiPriceSource : "";
  if (!/^(own|house|kind|comps)$/.test(src)) return null;
  const v = body.aiPrice;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v >= 100_000) return null;
  return { ai_price: Math.round(v * 100) / 100, ai_price_source: src };
}

/** The drafts row to insert for a create body. */
export function draftRowFromBody(userId: string, body: Body) {
  const specifics = body.itemSpecifics !== undefined ? sanitizeStoredSpecifics(body.itemSpecifics) : undefined;
  const row = {
        // Explicit stamp, even though the DB column also defaults to
        // auth.uid() — defense-in-depth matches the rest of this codebase.
        user_id: userId,
        title: body.title ?? null,
        brand: body.brand ?? null,
        color: body.color ?? null,
        size: body.size ?? null,
        condition: body.condition ?? null,
        flaws: body.flaws ?? null,
        custom_sku: normalizeCustomSku(body.customSku),
        ...(typeof body.skuLiveOk === "string" ? { sku_live_ok: normalizeCustomSku(body.skuLiveOk) } : {}),
        suggested_price: body.suggestedPrice ?? null,
        avg_sold: body.avgSold ?? null,
        active_range_low: body.activeRangeLow ?? null,
        active_range_high: body.activeRangeHigh ?? null,
        sell_odds: body.sellOdds ?? null,
        thumbnail_url: body.thumbnailUrl ?? null,
        photo_urls: body.photoUrls ?? null,
        item_type: body.itemType ?? null,
        theme: body.theme ?? null,
        style: body.style ?? null,
        material: body.material ?? null,
        sleeve_length: body.sleeveLength ?? null,
        neckline: body.neckline ?? null,
        fit: body.fit ?? null,
        pattern: body.pattern ?? null,
        description: body.description ?? null,
        vintage: body.vintage ?? null,
        character: body.character ?? null,
        character_family: body.characterFamily ?? null,
        year_manufactured: body.yearManufactured ?? null,
        season: body.season ?? null,
        store_category_id: body.storeCategoryId ?? null,
        store_category_name: body.storeCategoryName ?? null,
        cost_basis: body.costBasis ?? null,
        is_heavy: body.isHeavy ?? false,
        shipping_cost: body.shippingCost ?? null,
        shipping_mode: "calculated", // calculated-only; older clients may still send free/buyer_pays
        ...(body.bestOfferFloor !== undefined && { best_offer_floor: body.bestOfferFloor ?? null }),
        ...(specifics !== undefined && { item_specifics: specifics }),
        ...(body.packageOverride !== undefined && { package_override: packageOverrideValue(body.packageOverride) }),
        ...(body.photoHash !== undefined && { photo_hash: body.photoHash ?? null }),
        ...(body.photoOriginals !== undefined && { photo_originals: photoOriginalsValue(body.photoOriginals) }),
        ...(typeof body.authenticityChecked === "boolean" && { authenticity_checked: body.authenticityChecked }),
        // Plan item 25: the first saved title (the AI's), to learn the seller's title edits.
        ...(typeof body.title === "string" && body.title.trim() && { ai_title: body.title.trim().slice(0, 200) }),
        // Dec 13, 2026: the price Listflow suggested (before any edit) and its source.
        ...(aiPriceOf(body) !== null && { ai_price: aiPriceOf(body) }),
        ...(typeof body.aiPriceSource === "string" && /^(own|house|kind|comps|estimate)$/.test(body.aiPriceSource) && { ai_price_source: body.aiPriceSource }),
      };
  return row;
}

/**
 * Columns added by migrations that may not be applied yet (027, 035). When
 * a write fails because one is missing, returns the values without it so
 * the rest still saves; null when the error is something else.
 */
export const OPTIONAL_DRAFT_COLUMNS = ["item_specifics", "sku_live_ok", "best_offer_floor", "package_override", "photo_hash", "photo_originals", "authenticity_checked", "ai_title", "ai_price", "ai_price_source"] as const;
export function withoutMissingColumn<T extends Record<string, unknown>>(values: T, error: { code?: string; message?: string } | null | undefined): T | null {
  for (const col of OPTIONAL_DRAFT_COLUMNS) {
    if (col in values && isMissingColumnError(error, col)) {
      const rest = { ...values };
      delete rest[col];
      return rest;
    }
  }
  return null;
}

/**
 * drafts.package_override (migration 052): the item's own package. null
 * clears it (back to the estimate). Partial values are fine (e.g. weight only).
 */
export function packageOverrideError(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "packageOverride must be an object or null.";
  const o = v as Record<string, unknown>;
  const n = (k: string, lo: number, hi: number) => o[k] === undefined || o[k] === null || (typeof o[k] === "number" && Number.isFinite(o[k]) && (o[k] as number) >= lo && (o[k] as number) <= hi);
  if (!n("weightOz", 1, 1120)) return "Package weight must be between 1 oz and 70 lb.";
  for (const k of ["lengthIn", "widthIn", "heightIn"]) if (!n(k, 1, 108)) return "Package sides must be 1–108 inches.";
  if (o.packageType !== undefined && o.packageType !== null && !["PACKAGE_THICK_ENVELOPE", "PARCEL_OR_PADDED_ENVELOPE", "MAILING_BOX"].includes(String(o.packageType))) return "Unknown package type.";
  return null;
}

/** Only the known keys are stored; an empty object is stored as null. */
export function packageOverrideValue(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["weightOz", "packageType", "lengthIn", "widthIn", "heightIn"]) if (o[k] !== undefined && o[k] !== null) out[k] = o[k];
  return Object.keys(out).length ? out : null;
}

/**
 * drafts.photo_hash / photo_originals (migration 053): the cover photo's
 * perceptual hash (16 hex) and {fixedUrl: originalUrl} for auto-fixed photos.
 */
export function photoExtrasError(hash: unknown, originals: unknown): string | null {
  if (hash !== undefined && hash !== null && (typeof hash !== "string" || !/^[0-9a-f]{16}$/.test(hash))) return "photoHash must be 16 hex characters or null.";
  if (originals === undefined || originals === null) return null;
  if (typeof originals !== "object" || Array.isArray(originals)) return "photoOriginals must be an object or null.";
  const entries = Object.entries(originals as Record<string, unknown>);
  if (entries.length > 24) return "photoOriginals: at most 24 photos.";
  // Private draft photos are "/api/photos/<user>/<file>" links, not https (Dec 2026 fix: those were refused).
  const okUrl = (u: unknown) => typeof u === "string" && (/^https:\/\//.test(u) || isPrivatePhotoRef(u));
  for (const [k, v] of entries) if (!okUrl(k) || !okUrl(v)) return "photoOriginals must map photo URLs to photo URLs.";
  return null;
}

export function photoOriginalsValue(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== "object") return null;
  const out: Record<string, string> = {};
  for (const [k, u] of Object.entries(v as Record<string, unknown>)) if (typeof u === "string") out[k] = u;
  return Object.keys(out).length ? out : null;
}
