// EBAY_API_MODE switch for the 2027 eBay API migration (see
// MIGRATION-EBAY-2027.md). eBay shuts down the Trading (XML) API on
// June 30, 2027; each Trading call Listflow makes gets a modern (REST /
// GraphQL) replacement behind this switch, one call at a time.
//
//   EBAY_API_MODE=legacy|modern          default for every call (unset = legacy)
//   EBAY_API_MODE_<CALL>=legacy|modern   per-call override, e.g.
//                                        EBAY_API_MODE_GETMYEBAYSELLING=modern
//
// Safety rules (tested in mode.test.ts):
//  * Anything but the exact word "modern" means legacy.
//  * A call only goes modern if its modern version exists (MODERN_READY).
//  * Calls that WRITE to eBay never go modern from the global switch: each
//    write needs its OWN per-call override (EBAY_API_MODE_ENDITEM=modern)
//    AND EBAY_MODERN_WRITES=1, so writes move one call at a time.
//  * Paired calls switch together: buyer-question replies need the same
//    message ids the list returned, so GetMemberMessages only goes modern
//    when AddMemberMessageRTQ does too.
//  * Modern READ calls fall back to the legacy call on any error while the
//    legacy API still exists (fallback.ts), so turning one on can't break a page.

export type ApiMode = "legacy" | "modern";
type Env = Record<string, string | undefined>;

/** Trading calls Listflow makes that only read from eBay. */
export const READ_CALLS = ["GetMyeBaySelling", "GetItem", "GetSellerEvents", "GetSellerTransactions", "GetBestOffers", "GetMemberMessages", "GetUser", "GetStore"] as const;
/** Trading calls that change something on eBay. */
export const WRITE_CALLS = ["AddFixedPriceItem", "VerifyAddFixedPriceItem", "ReviseFixedPriceItem", "RelistFixedPriceItem", "EndItem", "RespondToBestOffer", "AddMemberMessageRTQ"] as const;
export type TradingCallName = (typeof READ_CALLS)[number] | (typeof WRITE_CALLS)[number];

/** Calls whose modern version is written and tested (read-only first). */
export const MODERN_READY: ReadonlySet<TradingCallName> = new Set<TradingCallName>([
  // reads (fall back to legacy on any error until 2027-06-30)
  "GetMyeBaySelling", "GetItem", "GetSellerTransactions", "GetSellerEvents", "GetMemberMessages", "GetUser", "GetStore",
  // writes (never fall back; per-call override + EBAY_MODERN_WRITES=1)
  "AddFixedPriceItem", "VerifyAddFixedPriceItem", "ReviseFixedPriceItem", "RelistFixedPriceItem", "EndItem", "AddMemberMessageRTQ",
]);
// Not built: GetBestOffers / RespondToBestOffer. eBay's guide maps the seller
// side to the GraphQL Offer API (acceptOffer / counterOffer / declineOffer
// with offerId + itemId), but the seller-side offer LIST query isn't
// documented yet (Dec 2026). They stay legacy (paired) until it is.

/** Calls that must switch together (ids from one are used by the other). */
const PAIRED: Partial<Record<TradingCallName, TradingCallName>> = {
  GetMemberMessages: "AddMemberMessageRTQ",
  AddMemberMessageRTQ: "GetMemberMessages",
  GetBestOffers: "RespondToBestOffer",
  RespondToBestOffer: "GetBestOffers",
};

const isWrite = (c: TradingCallName) => (WRITE_CALLS as readonly string[]).includes(c);

function requested(call: TradingCallName, env: Env): ApiMode {
  const own = env[`EBAY_API_MODE_${call.toUpperCase()}`]?.trim().toLowerCase();
  if (own === "modern" || own === "legacy") return own;
  // The global switch only moves READS; a write needs its own override.
  if (isWrite(call)) return "legacy";
  return env.EBAY_API_MODE?.trim().toLowerCase() === "modern" ? "modern" : "legacy";
}

function allowed(call: TradingCallName, env: Env): boolean {
  if (!MODERN_READY.has(call)) return false;
  if (isWrite(call) && env.EBAY_MODERN_WRITES !== "1") return false;
  return requested(call, env) === "modern";
}

/** Which API this call should use right now. */
export function apiModeFor(call: TradingCallName, env: Env = process.env): ApiMode {
  if (!allowed(call, env)) return "legacy";
  const partner = PAIRED[call];
  if (partner && !allowed(partner, env)) return "legacy";
  return "modern";
}

/** For Settings / health: what each call is using (never secret values). */
export function apiModeSummary(env: Env = process.env): Array<{ call: TradingCallName; mode: ApiMode; write: boolean; modernReady: boolean }> {
  return [...READ_CALLS, ...WRITE_CALLS].map((call) => ({ call, mode: apiModeFor(call, env), write: isWrite(call), modernReady: MODERN_READY.has(call) }));
}
