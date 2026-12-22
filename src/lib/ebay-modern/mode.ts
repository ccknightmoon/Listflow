// EBAY_API_MODE switch for the 2027 eBay API migration (see
// MIGRATION-EBAY-2027.md). eBay shuts down the Trading (XML) API on
// June 30, 2027; each Trading call Listflow makes gets a modern (REST /
// GraphQL) replacement behind this switch, one call at a time.
//
//   EBAY_API_MODE=legacy|shadow|auto|modern          default for every READ (unset = legacy)
//   EBAY_API_MODE_<CALL>=legacy|shadow|auto|modern   per-call override, e.g.
//                                                    EBAY_API_MODE_GETMYEBAYSELLING=modern
//
// Rollout modes for READS (shadow.ts):
//   legacy  Trading only (today).
//   shadow  Trading answers the page; the new API runs alongside on a sample
//           of calls and every difference is logged to app_events
//           (ebay.shadow.<call>). Nothing the seller sees changes.
//   auto    shadow until the last N comparisons for that call (per seller)
//           were all clean, then the new API answers (still compared on a
//           sample; one difference sends it back to Trading). Fallback to
//           Trading on any error, as with modern.
//   modern  the new API answers; Trading only as the error fallback.
// WRITES only know legacy | modern (shadow/auto = legacy): a write can't be
// "tried both ways".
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
/** What a READ call does right now (see the rollout modes above). */
export type ReadMode = "legacy" | "shadow" | "auto" | "modern";
type Env = Record<string, string | undefined>;

/** Trading calls Listflow makes that only read from eBay. */
export const READ_CALLS = ["GetMyeBaySelling", "GetItem", "GetSellerEvents", "GetSellerTransactions", "GetBestOffers", "GetMemberMessages", "GetUser", "GetStore", "GetFeedback"] as const;
/** Trading calls that change something on eBay. */
export const WRITE_CALLS = ["AddFixedPriceItem", "VerifyAddFixedPriceItem", "ReviseFixedPriceItem", "RelistFixedPriceItem", "EndItem", "RespondToBestOffer", "AddMemberMessageRTQ", "ReviseInventoryStatus", "RespondToFeedback"] as const;
export type TradingCallName = (typeof READ_CALLS)[number] | (typeof WRITE_CALLS)[number];

/** Calls whose modern version is written and tested (read-only first). */
export const MODERN_READY: ReadonlySet<TradingCallName> = new Set<TradingCallName>([
  // reads (fall back to legacy on any error until 2027-06-30)
  "GetMyeBaySelling", "GetItem", "GetSellerTransactions", "GetSellerEvents", "GetMemberMessages", "GetUser", "GetStore",
  // writes (never fall back; per-call override + EBAY_MODERN_WRITES=1)
  "AddFixedPriceItem", "VerifyAddFixedPriceItem", "ReviseFixedPriceItem", "RelistFixedPriceItem", "EndItem", "AddMemberMessageRTQ",
]);
// Not built: ReviseInventoryStatus (price-only changes, Dec 2026; stays legacy,
// falls back to ReviseFixedPriceItem in ebay-price.ts). Modern: updateListing price only.
// Not switched here: GetFeedback / RespondToFeedback (Reviews). The REST
// Feedback API is built (ebay-feedback.ts) and used as soon as the seller
// allows eBay's feedback permission; Trading only fills in without it.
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

const MODES: readonly ReadMode[] = ["legacy", "shadow", "auto", "modern"];
const asMode = (v: string | undefined): ReadMode | null => {
  const m = v?.trim().toLowerCase();
  return m && (MODES as readonly string[]).includes(m) ? (m as ReadMode) : null;
};

function requestedRaw(call: TradingCallName, env: Env): ReadMode {
  const own = asMode(env[`EBAY_API_MODE_${call.toUpperCase()}`]);
  if (own) return own;
  // The global switch only moves READS; a write needs its own override.
  if (isWrite(call)) return "legacy";
  return asMode(env.EBAY_API_MODE) ?? "legacy";
}

function requested(call: TradingCallName, env: Env): ApiMode {
  return requestedRaw(call, env) === "modern" ? "modern" : "legacy";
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

/**
 * Rollout mode of a READ call. Writes always answer "legacy" here (use apiModeFor).
 * shadow needs only a built modern version (it never serves the answer);
 * auto/modern also need the paired call to be able to go modern.
 */
export function readModeFor(call: TradingCallName, env: Env = process.env): ReadMode {
  if (isWrite(call) || !MODERN_READY.has(call)) return "legacy";
  const want = requestedRaw(call, env);
  if (want === "legacy" || want === "shadow") return want;
  const partner = PAIRED[call];
  // A paired read can only SERVE modern answers when its partner write is modern too;
  // until then it can still be compared.
  if (partner && !allowedRaw(partner, env)) return "shadow";
  return want;
}

function allowedRaw(call: TradingCallName, env: Env): boolean {
  if (!MODERN_READY.has(call)) return false;
  if (isWrite(call)) return env.EBAY_MODERN_WRITES === "1" && requestedRaw(call, env) === "modern";
  const m = requestedRaw(call, env);
  return m === "modern" || m === "auto";
}

/** For Settings / health: what each call is using (never secret values). */
export function apiModeSummary(env: Env = process.env): Array<{ call: TradingCallName; mode: ApiMode; rollout: ReadMode; write: boolean; modernReady: boolean }> {
  return [...READ_CALLS, ...WRITE_CALLS].map((call) => ({ call, mode: apiModeFor(call, env), rollout: isWrite(call) ? apiModeFor(call, env) : readModeFor(call, env), write: isWrite(call), modernReady: MODERN_READY.has(call) }));
}
