// Runs the modern version of a READ call and, if it fails for any reason
// (including a permission the seller hasn't granted yet, e.g. sell.listing.read),
// quietly uses the legacy call instead -- logged once per call + error kind.
// Only for reads: a failed write is never retried a second way. After eBay's
// Trading shutdown there is nothing to fall back to, so the error surfaces.
import { apiModeFor, type TradingCallName } from "./mode";
import { ModernApiError } from "./graphql";

/** Trading API shutdown (eBay email, Dec 1, 2026). After this, no fallback. */
export const LEGACY_SHUTDOWN = "2027-06-30";

const warned = new Set<string>();

export async function readWithFallback<T>(call: TradingCallName, modern: () => Promise<T>, legacy: () => Promise<T>, now = Date.now()): Promise<T> {
  if (apiModeFor(call) !== "modern") return legacy();
  try {
    return await modern();
  } catch (e) {
    const legacyAlive = now < Date.parse(`${LEGACY_SHUTDOWN}T00:00:00Z`);
    const kind = e instanceof ModernApiError ? e.kind : "error";
    const key = `${call}:${kind}`;
    if (!warned.has(key)) {
      warned.add(key);
      console.warn(`[ebay-modern] ${call} modern path failed (${kind}): ${(e as Error).message}${legacyAlive ? " -- using legacy" : ""}`);
    }
    if (!legacyAlive) throw e;
    return legacy();
  }
}

/** Test helper. */
export function _resetFallbackWarnings() {
  warned.clear();
}
