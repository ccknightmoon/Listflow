// Every eBay Trading API call Listflow makes, with eBay's lifecycle status.
// Checked against https://developer.ebay.com/develop/get-started/api-deprecation-status
// and the Trading API release notes on 2026-11-25. The test next to this
// file fails if code starts using a Trading call that isn't listed here,
// or if a listed call's decommission date gets close -- so a shutdown can't
// sneak up on the app.
//
// Dec 1, 2026: eBay emailed every developer that ALL Traditional (SOAP/XML)
// APIs, including the whole Trading API, and Auth'n'Auth shut down on
// June 30, 2027 ("no extensions or exceptions"). Every call below is now
// deprecated with that date. The plan is MIGRATION-EBAY-2027.md; modern
// versions live in src/lib/ebay-modern/ behind EBAY_API_MODE.
export type CallStatus = "supported" | "deprecated";

export interface TradingCallInfo {
  status: CallStatus;
  /** eBay's announced decommission date (YYYY-MM-DD), if any. */
  decommission: string | null;
  /** What eBay's migration guide says replaces it. */
  replacement: string;
  usedFor: string;
}

export const CHECKED_ON = "2026-12-01";
/** eBay developer email, Dec 1, 2026. */
export const TRADING_SHUTDOWN = "2027-06-30";

export const TRADING_CALLS: Record<string, TradingCallInfo> = {
  AddFixedPriceItem: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API createListing (GraphQL)", usedFor: "publish" },
  VerifyAddFixedPriceItem: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API createListing with options VALIDATE", usedFor: "Check with eBay (dry run)" },
  ReviseFixedPriceItem: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API updateListing", usedFor: "edit in place, price changes, store category" },
  ReviseInventoryStatus: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API updateListing (price only)", usedFor: "price changes (price-only, skips item-specific re-checks)" },
  RelistFixedPriceItem: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API relistListing", usedFor: "relist ended" },
  EndItem: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API endListing", usedFor: "delist" },
  GetItem: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API sellerListings", usedFor: "two-way sync, import, thumbnails" },
  GetMyeBaySelling: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API sellerListingSearch", usedFor: "Live / Ended / Scheduled lists, Home counts" },
  GetSellerEvents: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Listing API sellerListingSearch (modifiedAtRange)", usedFor: "background sync" },
  GetSellerTransactions: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Fulfillment API getOrders (REST) / Order API orders (GraphQL)", usedFor: "Sales, Ship, Home" },
  GetBestOffers: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Offer API sellerNegotiationHistory (GraphQL)", usedFor: "Offers" },
  RespondToBestOffer: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Offer API acceptOffer / counterOffer / declineOffer (GraphQL)", usedFor: "Offers" },
  GetMemberMessages: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Message API getConversations (REST)", usedFor: "Buyer questions" },
  AddMemberMessageRTQ: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Message API sendMessage (REST)", usedFor: "Reply to buyer questions" },
  GetFeedback: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Feedback API getFeedback (REST, commerce.feedback)", usedFor: "Reviews, until the seller allows the feedback permission" },
  RespondToFeedback: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Feedback API respondToFeedback (REST, commerce.feedback)", usedFor: "Reply to a review, until the seller allows the feedback permission" },
  GetUser: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Identity API getUser (REST)", usedFor: "account-deletion matching" },
  GetStore: { status: "deprecated", decommission: TRADING_SHUTDOWN, replacement: "Stores API getStore / getStoreCategories (REST)", usedFor: "store categories" },
};

/** Trading calls eBay has deprecated that Listflow must never start using. */
export const KNOWN_DEPRECATED: Record<string, string> = {
  GetOrders: "2027-06-30 (use Fulfillment API getOrders)",
  CompleteSale: "2027-06-30 (Order / Fulfillment / Feedback APIs)",
  GeteBayDetails: "2027-06-30 (Metadata API)",
  SetShippingDiscountProfiles: "2027-01-30 (Account API v2 combined shipping rules)",
  GetShippingDiscountProfiles: "2027-01-30 (Account API v2 combined shipping rules)",
  UploadSiteHostedPictures: "decommissioned 2026-09-30 (Media API)",
  GetCategoryFeatures: "decommissioned 2026-06-04 (Metadata API)",
  GetCategories: "decommissioned 2026-04-15 (Taxonomy API)",
  GetCategoryMappings: "decommissioned 2025-06-02 (Taxonomy API)",
};

const DAY_MS = 86_400_000;

/** Calls whose shutdown is within `days` (or past) -- should be empty. */
export function callsNearShutdown(now = Date.now(), days = 180): string[] {
  return Object.entries(TRADING_CALLS)
    .filter(([, i]) => i.decommission && Date.parse(i.decommission) - now < days * DAY_MS)
    .map(([name]) => name);
}
