# eBay API migration — must be finished before June 30, 2027

_Written Dec 1, 2026, the day eBay's Developers Program email arrived. Branch: `feat/ebay-modern-apis`._

## What the email means for Listflow (plain English)

eBay is switching off its old "Traditional" APIs on **June 30, 2027, with no extensions**. Listflow does most of its eBay work through one of them, the **Trading API**: publishing, editing prices, ending, relisting, reading your listings, sales, buyer questions and offers. If nothing changes, on July 1, 2027 Listflow would stop being able to list or sync.

Good news:

- **Sign-in is already fine.** Listflow uses OAuth (eBay's modern sign-in) for every call, including Trading. It has never used the old "Auth'n'Auth" tokens. Nothing to redo there.
- **About half the app already uses modern APIs**: pricing (Browse), categories and item specifics (Taxonomy), business policies (Account), fees and taxes (Finances), views (Analytics), offers to watchers (Negotiation), markdowns and promoted listings (Marketing), account-deletion notices (Notification). None of those are affected.
- **The listings you edit in the eBay app keep working.** See the next section.

## The big question: will listings still be editable in the eBay app?

Yes, if we use the right replacement. Evidence (eBay's own pages, checked Dec 1, 2026):

1. eBay's **Listing API reference** (developer.ebay.com/develop/api/sell/listing) says: _"The following mutations do not support listings that were created through the Inventory API … updateListing, bulkUpdateInventory, relistListing. To manage Inventory API-based listings, continue using the Inventory API."_ So the new GraphQL **Listing API** is the successor of Trading-style listings, a separate family from the Inventory API.
2. The **Modern APIs Migration Guide** maps Trading straight onto that Listing API: AddFixedPriceItem/VerifyAdd… → `createListing` (with `options: VALIDATE` for the dry run), ReviseFixedPriceItem → `updateListing`, RelistFixedPriceItem → `relistListing`, EndItem → `endListing`, GetItem → `sellerListings`, GetMyeBaySelling/GetSellerEvents → `sellerListingSearch`.
3. eBay's **Listing Management guide** still says _"An active listing created using the Inventory API cannot be revised using Trading API Revise/Relist calls"_, and the Inventory API overview says such listings can't be edited in Seller Hub. That is the exact problem we hit before. It's specific to the **Inventory API**.

**Decision:** move to the **GraphQL Listing API**, not back to the Inventory API.

- Your existing ~1,250 Trading-made listings are managed by the Listing API as they are. No conversion is needed.
- **Do NOT use `bulkMigrateListing`.** It converts Trading listings *into* Inventory-API listings, which is the direction that breaks editing in the eBay app.
- One thing has to be confirmed by a real listing before the switch: that a listing made with `createListing` is editable in the eBay app the way a Trading listing is. eBay's docs strongly suggest it (it's the Trading successor and isn't an Inventory listing), but they don't say it in so many words. Test plan: step 4 below.
- Side note: Listflow's old "Inventory fallback" publish path (`upsertInventoryItem` → `publishOffer`) creates Inventory-API listings. It isn't the default, but when the write path moves (step 4), remove it so it can never create a listing you can't edit.

## Call-by-call

Status/date from eBay's email (all Trading → June 30, 2027) and the API Deprecation Status page.

| # | Current call (Trading XML) | Used for | Modern replacement | Shuts down | Risk | Built? |
|---|---|---|---|---|---|---|
| 1 | GetMyeBaySelling | Live / Ended / Scheduled lists, Home counts, aging, offers, sync | Listing API `sellerListingSearch` (GraphQL) | 2027-06-30 | Medium: no WatchCount in the new API (watchers come from Negotiation API); field names need one check | ✅ read, flag |
| 2 | GetItem | import, two-way sync, Edit in Listflow, thumbnails | Listing API `sellerListings` (GraphQL) | 2027-06-30 | Low–medium: one listing per call (same as today) | ✅ read, flag |
| 3 | GetSellerEvents | background sync ("what changed") | `sellerListingSearch` with `modifiedAtRange` | 2027-06-30 | Low | next |
| 4 | GetSellerTransactions | Ship (to-ship list) | Fulfillment API `getOrders` (REST) | 2027-06-30 | Low (stable, documented API) | ✅ Ship list, flag |
| 4b | GetSellerTransactions | Sales, Home "last 7 days", dashboard | Fulfillment `getOrders` + Finances (already used) | 2027-06-30 | Medium: sales history beyond 90 days comes from Finances | next |
| 5 | GetMemberMessages | Buyer questions | Message API `getConversations` (REST, `commerce.message`) | 2027-06-30 | Medium: ids differ from Trading, so it switches together with #13 | ✅ read (stays off until #13) |
| 6 | GetBestOffers | Offers page | Offer API `sellerNegotiationHistory` (GraphQL) | 2027-06-30 | Medium | next |
| 7 | GetUser | account-deletion matching, eBay user id | Identity API `getUser` (REST) | 2027-06-30 | Low | next |
| 8 | GetStore | store categories (shelves) | Stores API `getStoreCategories` (REST) | 2027-06-30 | Low | next |
| 9 | VerifyAddFixedPriceItem | "Check with eBay" dry run | `createListing` with `options: VALIDATE` | 2027-06-30 | Low (no listing made) | write — later |
| 10 | AddFixedPriceItem | publish | `createListing` | 2027-06-30 | **High**: every new listing; must confirm eBay-app editing first | write — later |
| 11 | ReviseFixedPriceItem | price edits, Update on eBay, store category, price drops | `updateListing` (+ `bulkUpdateInventory` for price/qty, 4 at a time) | 2027-06-30 | **High**: arrays (photos, specifics) are full replacements | write — later |
| 12 | RelistFixedPriceItem | relist ended | `relistListing` | 2027-06-30 | Medium | write — later |
| 13 | EndItem | delist / sold elsewhere | `endListing` (needs `endListingReason`) | 2027-06-30 | Medium | write — later |
| 14 | RespondToBestOffer | accept/counter/decline | Offer API `acceptOffer` / `counterOffer` / `declineOffer` | 2027-06-30 | Medium (with #6) | write — later |
| 15 | AddMemberMessageRTQ | reply to buyer | Message API `sendMessage` | 2027-06-30 | Medium (with #5) | write — later |

Not affected (already modern REST): Browse, Taxonomy, Account v1, Finances, Analytics, Negotiation, Marketing, Notification `getPublicKey`, Inventory (`bulk_update_price_quantity`, location). Not used at all: Shopping, Finding, Merchandising, Post-Order, Auth'n'Auth.

## Permissions (OAuth scopes)

| Scope | Needed for | Status |
|---|---|---|
| `sell.inventory`, `sell.inventory.readonly`, `sell.account.readonly`, `sell.finances`, base `api_scope` | today's features | granted |
| `sell.fulfillment` | orders (#4) | in "Reconnect eBay to unlock" (extended) |
| `sell.marketing`, `sell.analytics.readonly` | markdowns, promoted, views | extended |
| `sell.listing.read` | #1–3 reads | **new**: `/api/ebay/connect?scopes=modern` |
| `sell.listing` | #9–13 writes | add when writes are built |
| `commerce.message` | #5, #15 | **new**: `?scopes=modern` |
| Offer API scope | #6, #14 | check in eBay's reference when built |

Before reconnecting with `?scopes=modern`, Sel checks that `sell.listing.read` and `commerce.message` are listed on the app's **Application Keys → OAuth scopes** page. Asking for a scope the keyset doesn't have makes eBay's consent screen fail. Nothing changes until he reconnects, and the old connection keeps working.

## How the switch works (already built)

- `EBAY_API_MODE=legacy|modern`. Unset means **legacy**, so production behaves exactly as today. Per call: `EBAY_API_MODE_GETITEM=modern`, `EBAY_API_MODE_GETMYEBAYSELLING=modern`, `EBAY_API_MODE_GETSELLERTRANSACTIONS=modern`, etc.
- Reads only. Calls that write to eBay can't be switched by the flag; they also need `EBAY_MODERN_WRITES=1`, and none is built yet. Tested.
- Paired calls switch together (buyer questions + reply; offers + respond).
- **Safety net:** if a modern read fails for any reason (a field name eBay renamed, a permission not granted yet, an outage), Listflow logs one warning (`[ebay-modern] … using legacy`) and uses the old call. This works until June 30, 2027.
- Code: `src/lib/ebay-modern/` (`mode.ts`, `graphql.ts`, `fallback.ts`, `listings.ts`, `orders.ts`, `messages.ts`), wired into `ebay-listings.ts`, `ebay-item.ts`, `ebay-ship-orders.ts`, `ebay-messages.ts`. Settings → Automation → server switches shows when it's on.
- Build alarm: `ebay-api-inventory.test.ts` now fails from **April 1, 2027** for any Trading call that still has no modern version.

## User impact

- **Today:** none. The flag is off.
- **Turning on reads:** the pages look the same. The one difference is that the "watchers" number on Live listings may be blank (the new listing search doesn't return it). Offers to watchers already use the Negotiation API, so they aren't affected.
- **Writes (Jan–Mar 2027):** publishing, price changes, ending and relisting move one at a time, each tested on a single real listing first. You'll see no change in the app, and listings stay editable in the eBay app.
- **One reconnect:** "Reconnect eBay" once, for the new permissions.

## Timeline (finish by end of March 2027, three months of buffer)

| When | Step |
|---|---|
| **Dec 2026, wk 1** (done) | Audit, this plan, flag + adapter, modern reads for listings / item / Ship / questions with tests. |
| Dec 2026, wk 2–3 | Sel: check scopes on Application Keys, reconnect with `?scopes=modern`. Turn on `EBAY_API_MODE_GETITEM=modern` on a **Preview** deployment, open a few items, read the logs. Fix any field names eBay rejects (use eBay's GraphQL Explorer, read-only). Then the same for `GETMYEBAYSELLING` and `GETSELLERTRANSACTIONS`. |
| Jan 2027 | Remaining reads: GetSellerEvents, Sales history, GetBestOffers, GetUser, GetStore. Turn reads on in production (fallback still protects). |
| Jan–Feb 2027 | Writes behind `EBAY_MODERN_WRITES=1`: `createListing` VALIDATE (dry run, no listing) → **one** real test listing with `createListing` → Sel edits it in the eBay app to confirm → `updateListing` / `endListing` / `relistListing` → offers and messages replies. Remove the Inventory fallback publish path. |
| Mar 2027 | Everything modern by default; legacy stays only as the read fallback. Run a full week of normal listing on modern. |
| Apr–Jun 2027 | Buffer. Remove Trading code before June 30. |

## What Sel needs to provide / do

1. **Application Keys page:** confirm `sell.listing`, `sell.listing.read` and `commerce.message` are listed for the production keyset (screenshot is enough). If they're missing, request them through eBay developer support or an Application Growth Check.
2. **Reconnect once** with `/api/ebay/connect?scopes=modern` after step 1.
3. **Sandbox (optional):** eBay's GraphQL Explorer runs on production only, and the Listing API's sandbox support isn't documented. Read checks are safe in production (they only read). For the write tests, the plan is one clearly-marked real test listing that Sel ends himself, unless sandbox keys (sandbox App ID / Cert ID / RuName + a sandbox seller login) are provided. Nothing is written to production eBay until Sel says go.
4. **Vercel cleanup (safe now):** delete the unused env vars `EBAY_USER_TOKEN` (an old manual token), `EBAY_DEV_ID`, `EBAY_OAUTH_REFRESH_TOKEN`, `EBAY_SHIPPING_FREE_ID`, `EBAY_SHIPPING_HEAVY_ID`, `EBAY_SHIPPING_CALCULATED_ID`, `EBAY_RETURN_POLICY_ID`. The code doesn't read any of them.

## Sources

- eBay Developers Program email to Sel, Dec 1, 2026 (legacy API + Auth'n'Auth shutdown June 30, 2027)
- [Modern APIs Migration Guide](https://developer.ebay.com/develop/guides/sell/modern-apis-migration-guide)
- [Listing API reference](https://developer.ebay.com/develop/api/sell/listing) (Inventory-listing restriction, scopes `sell.listing` / `sell.listing.read`)
- [Listing Management guide](https://developer.ebay.com/develop/guides/sell/listing-management)
- [Using eBay GraphQL APIs](https://developer.ebay.com/develop/guides/sell/using-ebay-graphql-apis) (endpoint `graphqlapi.ebay.com/graphql`, variables only, tokens up to 4,000 chars)
- [API Deprecation Status](https://developer.ebay.com/develop/get-started/api-deprecation-status)
- [Message API OpenAPI spec](https://developer.ebay.com/api-docs/master/commerce/message/openapi/3/commerce_message_v1_oas3.json)
- eBay Connect 2026 decks (AI migration "Agent Skills" and the public MCP, read-only for now): [developer program updates](https://developer.ebay.com/cms/files/connect-2026/developer_program_updates_2026_connect.pdf), [npm-public-api-mcp](https://github.com/eBay/npm-public-api-mcp)
