// Pure comparison helpers shared by the parity check (parity.ts) and the
// shadow rollout (shadow.ts). No eBay or database imports, so anything can use them.
import type { LiveItem } from "@/lib/ebay-item";

export interface Mismatch { id: string; field: string; legacy: unknown; modern: unknown }
export interface ParitySection {
  name: string;
  legacyCount: number | null;
  modernCount: number | null;
  onlyLegacy: string[];
  onlyModern: string[];
  mismatches: Mismatch[];
  /** Fields known to differ by design (e.g. watchers aren't in the new listing search). */
  expectedGaps?: string[];
  legacyError?: string;
  modernError?: string;
}

export const MAX_LIST = 25; // ids/mismatches kept per section (the counts stay exact)

/**
 * Values that mean the same thing compare equal: numbers by cents, times
 * within 5 seconds (eBay's two systems stamp e.g. a payment up to ~2 s
 * apart: seen in shadow mode, Dec 2026), text trimmed.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a == null || a === "") return b == null || b === "";
  if (b == null || b === "") return false;
  if (typeof a === "number" || typeof b === "number") return Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object).sort(), kb = Object.keys(b as object).sort();
    return sameValue(ka, kb) && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  const ta = Date.parse(String(a)), tb = Date.parse(String(b));
  if (/^\d{4}-\d\d-\d\dT/.test(String(a)) && Number.isFinite(ta) && Number.isFinite(tb)) return Math.abs(ta - tb) <= 5000;
  return String(a).trim() === String(b).trim();
}

/** Compare two id-keyed lists field by field. */
export function compareRecords<T extends Record<string, unknown>>(name: string, legacy: T[], modern: T[], key: (r: T) => string, fields: Array<keyof T & string>, expectedGaps: string[] = []): ParitySection {
  const L = new Map(legacy.map((r) => [key(r), r]));
  const M = new Map(modern.map((r) => [key(r), r]));
  const onlyLegacy = [...L.keys()].filter((k) => !M.has(k));
  const onlyModern = [...M.keys()].filter((k) => !L.has(k));
  const mismatches: Mismatch[] = [];
  for (const [id, l] of L) {
    const m = M.get(id);
    if (!m) continue;
    for (const f of fields) {
      if (expectedGaps.includes(f)) continue;
      if (!sameValue(l[f], m[f])) mismatches.push({ id, field: f, legacy: l[f], modern: m[f] });
    }
  }
  return {
    name,
    legacyCount: legacy.length,
    modernCount: modern.length,
    onlyLegacy: onlyLegacy.slice(0, MAX_LIST),
    onlyModern: onlyModern.slice(0, MAX_LIST),
    mismatches: mismatches.slice(0, MAX_LIST * 4),
    ...(expectedGaps.length ? { expectedGaps } : {}),
  };
}

/** Fields compared for one full listing (GetItem vs sellerListings). watchCount isn't in the new API. */
export const ITEM_FIELDS: Array<keyof LiveItem & string> = ["title", "price", "quantity", "quantitySold", "sku", "conditionId", "conditionDescription", "categoryId", "specifics", "pictures", "storeCategoryId", "status", "startTime", "bestOfferEnabled", "minimumBestOfferPrice", "descriptionHtml"];

/** A section with no differences at all. */
export function isClean(s: ParitySection): boolean {
  return !s.mismatches.length && !s.onlyLegacy.length && !s.onlyModern.length && !s.legacyError && !s.modernError;
}
