# Listflow — change notes

## Dec 4, 2026 — Speed plan build (`speed/phase-0` → `speed/phase-1` → `speed/phase-2` → `speed/phase-3`) — based on `docs/speed-plan` (= main 254a6c5 + SPEED-PLAN.md)

_Progress log; resume from the last phase marked done. Built in a sandbox clone (Claude's outputs folder `sp/`), fetched back to `~/Downloads/listflow`. Nothing sent to eBay; every eBay-writing automation is flag-gated and OFF._

Sel's answers (Dec 3): lists in the eBay app out of habit (Listflow should make that unnecessary) · SKU card = first OR last photo of an item (auto-detect both, learn his pattern) · default Best Offer floor 80% of price (new items + one-time bulk fix for live listings, preview + confirm, flag-gated) · cost never blocks listing (optional default cost per item type in Settings, blank by default).

### Phase 0 — measure (DONE, `speed/phase-0`)
- `src/lib/session-metrics.ts` (pure): every tap/keypress on Batch upload is an interaction; the gap since the previous one (capped at 20 s) is "your time", credited to the item card tapped (`#result-item-<n>`) or to the batch. When an item is **listed** (or explicitly **saved**), its AI answer (first non-pending result; price/floor = the suggestion) is compared with what was sent → **fields corrected** (title, brand, size, color, condition, type, flaws, price, floor, SKU, store category, eBay category, specifics, measurements, package).
- Sent: one `timing.review` row per batch of finished items (avg your-time, avg taps, how often each field was corrected) and `timing.session` rows (same sessionId, newest/largest kept) on each finished item (coalesced 10 s), page hide, leaving the page and a new batch. `/api/timings` accepts `{session}` (validated, numbers recomputed server-side).
- **Settings → App health → "Last session: X s/item, Y taps/item"** (+ items listed/saved, taps, your time vs wall time, fields corrected). "Your time per item" added to the step table. No migration (uses `app_events`, 050).
- Tests: `session-metrics.test.ts` (11). Learn-my-fixes corrections were already recorded from Batch upload edits (auto-save POST then PATCH → `diffCorrections`); unchanged.

## Dec 2, 2026 — `fix/refresh-listings` ("Refresh listing", single + bulk) — based on `main` (c567f06)

**Sel:** items listed Dec 1 before the title-quality + description-tighten code went live keep their old titles/descriptions; then (scope change) "refresh the whole listing so that it's upgraded and improved."

### What it does
- **Draft editor (live item) → "Refresh listing"** (`RefreshListingSheet`): saves what's on screen, then `POST /api/listings/refresh/plan` re-runs today's pipeline on the stored item and shows a per-field preview with checkboxes: **title** (subject first, blank-tag brand last, editable, x/80), **description** (before/after rendered inert in a sandboxed iframe: store intro once, one factual summary, no repeated title, no SKU, printed years only), **item specifics** (category refill of missing/required/recommended + size mapping exactly as Update on eBay sends them; + / → / − lines), **measurements** (from tape photos, only when the item has none, only confident values, never overwriting), **shipping weight/package** (preset, only when the item has none), **condition text**, **store category** (missing or wrong shelf), **photos** (Auto photo fix + best cover, in the browser; originals kept for "Use original"; before/after thumbnails), **eBay category** (only flagged when the stored one doesn't fit the garment) and **price** (pricing coach). Everything ticked by default except **price and category**. "Update on eBay (N changes)" → `POST /api/listings/refresh/apply`.
- **Inventory → Live → "Refresh listings"** (`RefreshListingsBulk`): items listed before the date (default `TITLE_QUALITY_LIVE_AT` = 2026-12-02 04:03:28 UTC, the first production deploy with the new rules, main 46ed704), previews 2 at a time, per-item summary ("Title, description, 4 specifics, weight"), expand for the same per-field rows, Select all/none, "Update selected on eBay" one at a time with a 1.5 s gap, progress, per-item result, Retry. **eBay-app imports** only appear with "Include items imported from the eBay app" and are never pre-selected (their eBay HTML description is kept; only the store intro is added, idempotently; title only gets the printed subject put first).
- **Sending** (`applyRefresh`): ReviseFixedPriceItem with ONLY the ticked fields → same item number, watchers, sales history. Quantity and policies are never sent; price (+ its offer floor) only when ticked; photos as readable signed links. Refused: sold, ended, Inventory-API listings, a title over 80, a price at/under the floor, photos that aren't the item's or the seller's own. Conflict check against the preview's live fingerprint (editor: "Update anyway" confirm; bulk: reported, never forced). One update per item at a time (in-flight lock) and a retry that would change nothing doesn't call eBay. eBay call limit (518) → 429; the bulk runner waits a minute, retries once, then stops. A category change eBay refuses is dropped and the rest still goes ("skipped" note). Never auto-sends.
- **AI cost:** one gpt-4o-mini photo read only for printed items (2 photos, low detail) and, only when measurements are missing, up to 6 sharper photos; one text call for the specifics refill. Each counted in the AI usage cap.
- Shared `loadDescriptionSettings` (publish + refresh read the notes/intro the same way). Rate-limit tiers: plan = ai, apply = bulk.
- **Fixed on the way:** `photoExtrasError` refused private photo links (`/api/photos/<user>/…`), so a batch save with an auto-fixed photo would have failed with "photoOriginals must map photo URLs to photo URLs" (no drafts saved since release/v3 went live, so nothing was lost).

### Sel's affected items (read-only, Dec 2; nothing sent)
Live items made in Listflow before the new rules: **5** (SKU 1656, 1747, 1748, 1749, 1750). Listed Dec 1–2 through Listflow: **3** (1748, 1749, 1750). SKU 1176 (Cubs, listed Nov 30) is an eBay-app import → excluded by default. Proposed titles below assume the photo read confirms the print (the app reads the photos and Sel can edit):
- 1750 (168898531420): "Dave Matthew’s band  Stand up 2005 Tee Music Sz M" → "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Medium Fruit of the Loom" (73/80); description drops the "concert in 2002"/"vintage"/fan talk; + weight 8 oz envelope (preset).
- 1749 (168898523443): "Michigan Corrections Association Tee Prison Humor  Size 2XL Black" → "Michigan Corrections Association T-Shirt Size 2XL Black Gildan"; + store category (none set), + weight 8 oz.
- 1748 (168898518705): "Hasbulla UFC Graphic Tee Sports Size XL Black cropped fighting." → "Hasbulla UFC T-Shirt Size XL Black"; + store category (none set), + weight 8 oz.
- 1747 Lacoste polo, 1656 Carhartt jacket (Nov 25–26): nothing printed → titles kept; description, specifics, weight and condition text refreshed.

### Checks
New tests: `listing-refresh.test.ts` (32: Sel's real 1748–1750 data, wrong year dropped, Gildan/FOTL last, imports, store intro idempotent incl. eBay-made HTML, request checks, only-ticked revise fields), `listing-refresh-server.test.ts` (11: plan changes nothing + price/category unticked, only ticked fields sent, conflict/force, no re-send, busy lock, 518 → 429, refused category dropped, bad input refused), `listing-refresh-client.test.ts` (9: bulk runner order/gap/no double send/rate-limit wait/conflict/cancel, photo proposal), `refresh-change-rows.render.test.ts` (3), + draft photo extras and rate tiers. Full suite **1,455 passing (194 files)**, `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed only in the sandbox build, not committed). No migration, no env change, nothing sent to eBay, no database writes.

## Dec 1, 2026 (late) — `fix/ebay-links` — based on `main` (= release/v3)

**Bug:** Inventory → Live → "Edit on eBay" opened eBay's 404 ("We looked everywhere!"). Cause: the link was `https://www.ebay.com/sh/edit-item/<id>`, which is not an eBay page (always 404, for any account). Separately, eBay's real edit page also 404s when the phone browser is signed in to a different eBay account than the seller (Sel's screenshot said "Hi Brenda!", seller = funkyvau_31).
- All eBay web links now come from `src/lib/ebay-links.ts` (tested): view `/itm/<id>`, edit `/sl/list?mode=ReviseItem&itemId=<id>` (eBay's Revise page; works for live and scheduled), order/label `/sh/ord/details?orderid=<order number>` (real OrderID now, legacy `<itemId>-<transactionId>` only as fallback). Each returns null for a missing/malformed id → the button is hidden.
- Note under Edit on eBay / Print label / Scheduled: "Opens eBay — make sure you're signed in as <username>" (from `ebay_connections.ebay_user_id`, now returned by `/api/ebay/connection-status` as `ebayUsername`; hidden if unknown). Desktop ⋯ menu shows it as a second line (`RowAction.hint`).
- Scheduled view: the eBay button now opens the edit page (a scheduled listing's /itm page isn't public yet). Draft editor's "missing specifics" link → edit page.
- Not verified from the sandbox (eBay pages need sign-in): whether the eBay iPhone app claims `/sl/list` as a universal link (`/itm/` it does). If it opens in Safari instead, it's the same page — just check the "Hi <name>" at the top.
- Checks: tsc clean, 1,399 tests (190 files) green, eslint 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed in the sandbox only, not committed).

## Dec 1, 2026 (evening) — `release/v3` (eBay switch prep + improvements) — based on `feat/next-improvements`

_Progress log; resume from the last item marked done. Built in a sandbox clone (`/tmp/v3`), fetched back to `~/Downloads/listflow`._

### Part A — eBay switch, prepared for a short scripted finish (DONE)
- **Docs re-check (Dec 1):** Modern APIs Migration Guide + "Using eBay GraphQL APIs" + Listing Creation guide. Fixes: the GraphQL input types are `SellerActiveListingSearchInput` (sellerListingSearch; was `SellerListingSearchInput`) and `SellerListingInput` (sellerListings; was `SellerListingsInput`) per eBay's reference anchors; GraphQL `extensions.category` APPLICATION = eBay's side (transient, not "our schema"); `createListing` now sends `inventoryTrackingBySku: false` (Trading's track-by-item-number behaviour; SKUs may repeat). Confirmed unchanged: headers (Authorization, X-EBAY-C-MARKETPLACE-ID, Content-Type; Content-Language isn't needed on any call we make), variables-only inputs, POST only, 200-with-errors, `options.operationMode: VALIDATE`, `listingIdentifier` + `endListingReason`, Fulfillment `lastmodifieddate`/`creationdate` filters + limit/offset/total, Message API `next` paging, TransactionID → orderLineItemId. Tests with eBay's documented payload shapes: `src/lib/ebay-modern/docs-payloads.test.ts`. (eBay's per-field Listing API reference page didn't load from the sandbox; anything still wrong shows up as `modern_error` in shadow, never to Sel.)
- **Rollout modes** (`mode.ts readModeFor`, `shadow.ts`, `shadow-status.ts`): reads `legacy | shadow | auto | modern` (global `EBAY_API_MODE` or per call `EBAY_API_MODE_<CALL>`). shadow = Trading answers, the new API runs alongside on a sample (≤1 per call per seller per 2 min per server, 10 s cap, 30-min pause after a permission error) and the result is logged to `app_events` as `ebay.shadow.<Call>` (clean / diff with fields / modern_error / skipped; hidden from App health problems). auto = shadow until the last N comparisons were clean (20; 10 for GetSellerEvents/GetMemberMessages; 3 for GetUser/GetStore), then the new API answers, still sampled; one diff → back to Trading. Writes: only legacy | modern (+ `EBAY_MODERN_WRITES=1`), unchanged.
- **Admin status:** `GET /api/admin/ebay-shadow[?days=7]` (read-only, Listflow DB only): per call runs/clean/diffs/errors, ready yes/no, advice, `readyToFlip`, and missing new-API permissions.
- **Reconnect prompt:** appears by itself (Home + Settings → eBay) when any `EBAY_API_MODE*` is shadow/auto/modern and the connection lacks a new-API permission. One tap → `/api/ebay/connect?scopes=modern` (includes the extended set). The callback now says plainly when eBay refused a permission (`invalid_scope`) or the seller cancelled; connection unchanged.
- **Vercel (Production only), set Dec 1 by Claude:** `ADMIN_USER_IDS=6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61` (opens the two read-only admin routes for Sel), `EBAY_API_MODE=shadow` (reads compared, Trading still answers; writes can't move with it). Live code on `main` doesn't read either (checked with git grep), so nothing changed for Sel today.

### Part B — improvements (in order; each its own commit with tests)
**Migration 053 — APPLIED to live Dec 1 (additive, verified: 7 columns + `automation_log` with RLS own-read).** `app_settings.photo_enhance / ai_history_enabled / smart_relist / bundle_offers / weekly_summary`, `drafts.photo_hash / photo_originals`, table `automation_log`. Settings API: `/api/settings/v3` (`src/lib/v3-settings.ts`; all off except photo fix).
1. ✅ **Auto photo fix** (`photo-enhance.ts` pure + `photo-enhance-client.ts`): straighten (edge projection, 1–8°), trim plain background (≥8% area, 4% margin), brighten dark/flat shots (gain ≤1.6, same on R/G/B), best front shot first (keeps the seller's first photo unless a tag/tape shot or <60% of the best of the first 4). Batch upload only, new uploads only; the untouched photo is uploaded too and kept in `drafts.photo_originals` → "Use original" on the photo in the draft editor (Undo works). Settings → Photos → "Auto-fix new photos" (ON; off = only scoring/hash). Also stores the cover's perceptual hash (`photo_hash`) for #3.

2. ✅ **List all ready** (`list-all-ready.ts`, `ListAllReady.tsx`, Inventory → Drafts): one tap loads every "Ready" draft (same readiness as the filter), runs **Check with eBay** on each (2 at a time; nothing listed by the check) and hands the ones eBay accepts to the existing publish queue (tray progress, per-item result, Retry there). Rejected ones show eBay's reason + "Check again". No double posts: listed/scheduled/queued drafts are skipped, each draft checked once per run, the queue dedupes, `/api/ebay/list` is idempotent. A connect/reconnect answer stops the run. Closing the sheet stops further checks.

3. ✅ **Duplicate catcher** (`duplicates.ts`, `POST /api/drafts/duplicates`, read-only): each analysed Batch upload card is compared with every Listflow item (drafts, live, sold, eBay-app imports): cover photo hash ≤6 bits apart = "same photo", ≤12 + same brand/similar title = "very similar photo", or same brand + size + similar title. The card shows "Looks like SKU 1749 (live on eBay): same photo. View · List anyway"; List (single or bulk) stops only on a strong match (same/very similar photo, score ≥0.85) until "List anyway"; title-only matches just warn. Older items have no photo hash yet, so for them only title/brand/size match.

4. ✅ **AI learns your history** (`seller-history.ts` + `-server.ts`; Settings → AI → "Learn from my past listings", OFF by default, `app_settings.ai_history_enabled`): one query per analysis request (≤300 recent rows) → for the item's brand/type, up to 5 of the seller's own listed/sold items (title, price, sold) + "usual" Department/Fit/… (≥60% of 3+) appended to the Pass B prompt as a ≤700-char "wording reference only; facts from THIS item's photos" block, plus a card hint "You've listed 3 like this before (2 sold), typical $32.00." Works on all three AI paths (item, batch, queue). Learn my fixes is unchanged.

5. ✅ **Smart relisting** (`smart-relist.ts` + `-server.ts`, `/api/automation/smart-relist`, Settings → Automation): OFF twice (Settings switch + env `SMART_RELIST_ENABLED=1`, NOT set). Plan: live ≥60 days (60/75/90/120/180) with no sale; skips watchers (≥3), pending offers, multi-qty with sales, no price, price under its own floor or cost, relisted by Listflow within the window; oldest first, ≤10/run. Action = EndItem + RelistFixedPriceItem (eBay copies title/photos/specifics/price/offer floor/policies — price never changed), item re-linked to the new number, logged in `automation_log`. "Preview what would be relisted" is read-only; "Relist these N now" needs both switches; the daily cron runs it when both are on. ("Sell similar" isn't in eBay's API; relist is the API equivalent.)

6. ✅ **Bundle offers to recent buyers** (`bundle-offers.ts` + `-server.ts`, `/api/automation/bundle-offers`, Settings → Automation): OFF twice (switch + env `BUNDLE_OFFERS_ENABLED=1`, NOT set) and needs `sell.fulfillment` (read orders) + `commerce.message` (send). Buyers with a paid order in the last 30 days get ONE eBay message (≤ every 30 days) with up to 3 live items of the same brand/type and a bundle price via eBay's "Request total": sum of prices − % (5/10/15/20), clamped up to the sum of each item's max(floor, cost); <5% left = no offer; items with no floor and no cost never included. Preview shows the exact message; cron sends only with both switches; logged in `automation_log`. New-API only (Fulfillment + Message), no Trading.

7. ✅ **Pricing coach** (`pricing-coach.ts`, `GET /api/pricing/coach` read-only, Business → Pricing coach): live items priced ≥40% and ≥$5 above the median of ≥2 of the seller's own similar sales (same brand + type/title words; real sold prices from the 90-day Sales feed + older `sold_at` items at listing price). Suggests a .99 price ~10% above that median, never under the item's floor or cost, never above today's price. Nothing changes until "Adjust" (confirm → the normal `/api/ebay/update-price`); Dismiss hides it on the device. Shared loader `own-sales-server.ts` (also used by the existing "What did I sell these for?" route, same output).

8. ✅ **Weekly summary** (`weekly-summary.ts` pure, `-server.ts`, `GET /api/summary/weekly`, Business → **This week** tab, deep link `?tab=week`): sold count, sales, profit (eBay's real fee + entered cost; sales with no cost are counted and called out, never guessed), best sellers, stuck 60+ days (oldest first), "source more of" (brand+type with the best 30-day sell-through). Optional Monday email (Resend, to the account email) and/or push (devices with Sold! alerts) — both OFF (Settings → Weekly summary); sent by the daily cron at most once per 6 days from Listflow's own records (marked approx.; no cross-seller reads with the service key). `push.ts` gained a generic `sendPush` (sale alerts unchanged).

9. ✅ **Whole-store profit** (`store-profit.ts`, `GET /api/business/store-profit?year=`, Business → **Store profit**): month-by-month sales, eBay costs (fees/ads/labels/refunds/other), net from eBay (Finances ledger, exact cents — every sale incl. eBay-app listings), your costs, profit, items sold and "no cost" count, plus a year total that equals the Taxes export (tested). Sales with no cost are listed with links (imports marked "from the eBay app") and never counted as $0. Imported items keep `cost_basis` blank (checked: import never sets it). Shared `tax-inputs-server.ts` now feeds both the Taxes export and this tab (export output unchanged).

10. ✅ **Seasonal sourcing tips** (`seasonal-tips.ts`, `GET /api/business/sourcing-tips`, Business → **Sourcing tips**): for this month + next (buy 4–8 weeks ahead), item types/categories that sold ≥1.3× more in those months than in an average month of the seller's own sales (Sales feed + `sold_at` history). Until there are ≥30 sales over ≥4 months it says so and shows general clothing resale seasonality, labelled "general, not your data yet" (today Sel's `sold_at` history starts Nov 2026, so expect general tips for a few months).

11. ✅ **Multi-seller readiness**: Settings → eBay → **Disconnect eBay** (`POST /api/ebay/disconnect`, `clearEbayDataFor`): deletes the seller's `ebay_connections` row (encrypted refresh token, ids, policy ids) + eBay-derived history/state (`active_listing_snapshots`, `auto_offer_log`, `price_drop_log`, `automation_log`, sync/import bookkeeping columns); drafts, photos, entered costs and live eBay listings untouched; links to eBay's third-party app permissions page (URL `accountsettings.ebay.com/uas/thirdpartypermissions` — Sel: confirm it opens the right page). No revoke call is made (eBay's token-revoke endpoint wasn't verified from here; deleting the only copy of the token stops all access). eBay's deletion notice uses the same function (+ `sale_costs`). Home "Get set up" gained a one-line how-it-works. Privacy got one sentence about Disconnect. **LAUNCH-READINESS.md flags Privacy/Terms for a lawyer's review — not claimed sufficient.**

### Checks (release/v3, Dec 1 evening)
- Every commit on the stack: `tsc` clean + full suite green (1,326 → 1,391 tests, 189 files on the tip). `eslint` 0 errors (16 warnings = main). `next build` clean on the tip (Google fonts stubbed only in the sandbox build, not committed).
- Live, read-only (Supabase SQL): 1,195 items (1,192 live — 1,187 imported from the eBay app, all with blank cost as intended — 3 drafts, 0 sold-stamped yet), duplicate eBay ids 0, duplicate SKUs 0, listed without date 0, live without photos 0, floor ≥ price 0, stuck jobs 0, overdue trash 0, app_events errors (7 d) 0. Nothing repaired.
- Vercel runtime errors (7 d): none. Supabase advisors: security = leaked-password protection off (Sel's dashboard toggle) + 2 INFO (service-only tables, intended); performance = unused-index INFO only (incl. the two new 053 indexes, unused until the code ships).
- Self-review fixes folded into their commits: shadow comparisons run after the response (Next `after()`), so Trading answers are never slower; auto-fixed photos keep the original as a Blob (not a second base64 string) so big batches don't double phone memory; the duplicate catcher only blocks List on strong (photo) matches.
- Not verifiable from the sandbox: eBay's per-field Listing API reference page (didn't load) — shadow mode is exactly the safe way to find any remaining field-name mismatch.

### Branches (for the push)
`main` (live) ← `fix/title-quality` ← `fix/description-tighten` ← `feat/next-improvements` ← `release/v3` (12 commits: Part A + 11 improvements, then this NOTES commit). `feat/ebay-modern-apis` = step 1 (e0df007, an ancestor of release/v3; remote still has the old pre-rebase 52e6844 → force-with-lease). `wip/next-improvements` is obsolete (its work is in feat/next-improvements).

### POST-PUSH RUNBOOK (orchestrator follows this, in order; stop at any red step)
1. **Verify deploy.** Vercel → latest Production deployment READY for main's tip; `get_runtime_errors` since the deploy = none new. Open `/api/health` → 200.
2. **Sel's permissions.** Sel opens Home → taps **Reconnect eBay to unlock new features** → approves on eBay. If eBay shows an error / the app says "refused one of the new permissions": Sel checks eBay Developer → Application Keys → OAuth scopes for `sell.listing`, `sell.listing.read`, `commerce.message`, `commerce.identity.readonly`, `sell.stores.readonly`; stop until they're there. Check: `/api/admin/ebay-shadow` → `missingModernPermissions: []`.
3. **Parity route.** Signed in as Sel: `/api/admin/ebay-parity?items=10`. Expected gaps only: watchers/thumbnails, EIAS token, multi-line order keys. Any `modernError` "Unknown type/field" → fix the query in `src/lib/ebay-modern/*.ts`, add a test, redeploy, repeat. Any field mismatch → fix the mapper, repeat.
4. **Shadow.** Let Sel use the app normally for ≥24 h (Inventory, Home, Ship, Sales, Messages, sync/import run by themselves). Then `/api/admin/ebay-shadow`: every call should show `ready: true` (or a reason). For a `diff`, read `lastProblem.detail.mismatches`, fix, redeploy (readiness starts over).
5. **Flip reads.** For each call in `readyToFlip`, add `EBAY_API_MODE_<CALL>=modern` in Vercel Production (or set `EBAY_API_MODE=auto` to let ready calls switch themselves and fall back on any diff), redeploy. Order: GetUser, GetStore, GetSellerEvents, GetItem, GetMyeBaySelling, GetSellerTransactions. Watch App health + runtime errors 24 h after each. GetMemberMessages stays compare-only until its reply call moves (step 7).
6. **Test listing (Preview only)** — exactly the 5 steps in MIGRATION-EBAY-2027.md "Test plan: the ONE real test listing": VALIDATE → create (TEST LISTING – DO NOT BUY, $199, SKU TEST-MODERN-1) → **Sel edits it in the eBay app** (the deciding check) → update → end → relist → end. Sel does the taps; never from the sandbox.
7. **Flip writes** only if step 6 passed: Production `EBAY_MODERN_WRITES=1` + per call `EBAY_API_MODE_VERIFYADDFIXEDPRICEITEM=modern`, then ADDFIXEDPRICEITEM, REVISEFIXEDPRICEITEM, ENDITEM, RELISTFIXEDPRICEITEM one per day; buyer replies (`ADDMEMBERMESSAGERTQ` + `GETMEMBERMESSAGES`) last. Rollback for any step = delete that env var + redeploy.

## Dec 1, 2026 — `feat/next-improvements` (eBay new-API write side, model comparison, tape measurements, shipping presets, step timing) — based on `fix/description-tighten`

Built while Sel was listing: no deploys, no env changes, no eBay writes. `feat/ebay-modern-apis` = this branch's first commit (rebased onto main, so it's an ancestor). Migrations: **052 APPLIED to live** (additive; 051 came with fix/description-tighten).

### 1. eBay 2027 migration, step 2 (all OFF by default)
- **Writes** (`src/lib/ebay-modern/listing-writes.ts`): AddFixedPriceItem → `createListing` (idempotencyKey = the draft's UUID), VerifyAdd… → `createListing` with `options.operationMode: VALIDATE` (nothing listed), ReviseFixedPriceItem → `updateListing`, Relist → `relistListing`, EndItem → `endListing` (NOT_AVAILABLE). Answers come back in the Trading result shape so publish/retry/link code is unchanged. Buyer replies → Message `sendMessage` (pairs with the Message API question list).
- **Switch rules** (`mode.ts`): reads move with `EBAY_API_MODE=modern` or `EBAY_API_MODE_<CALL>=modern` and fall back to Trading on any error until 2027-06-30. **Writes never move with the global switch**: each needs `EBAY_API_MODE_<CALL>=modern` AND `EBAY_MODERN_WRITES=1`; a failed modern write is shown, never retried through Trading. Offers (GetBestOffers/RespondToBestOffer) stay legacy: eBay hasn't documented the seller-side offer list yet.
- **Remaining reads** through `trading-shim.ts` (one switch point inside `tradingRequest`, answers in Trading XML so ~25 callers are unchanged): GetSellerTransactions → Fulfillment `getOrders` (lastmodifieddate window; Sales/Home/dashboard), GetSellerEvents → `sellerListingSearch` modifiedAtRange, GetUser → Identity (keeps the saved EIAS token), GetStore → Stores categories. Still direct Trading: GetItem in sales/ship thumbnails + benchmark, the sorted GetMyeBaySelling for Home's stale count, offers.
- **Parity check** (read-only): `GET /api/admin/ebay-parity[?items=5]`, admin = `ADMIN_USER_IDS`. Compares legacy vs modern for active listings, a sample of full listings, 30 days of sales, to-ship, 24 h of changes, user id, store categories; reports ids only one side has + field mismatches + eBay's exact error per side. Never writes (test-enforced).
- `?scopes=modern` now also asks for `sell.listing`, `commerce.identity.readonly`, `sell.stores.readonly`. **Test plan for the one real test listing**: MIGRATION-EBAY-2027.md (Preview only; VALIDATE first; create → edit in the eBay app → update → end → relist → end).
- Field names follow eBay's reference anchors but were never sent to eBay from here; the parity check and the VALIDATE step show any wrong one.

### 2. AI model comparison (Benchmark page)
- Pick a model and an optional "Compare with" model (datalist: gpt-4o-mini, gpt-4.1-mini, gpt-5-mini, gpt-4o, gpt-5.1). Same listings, both models one after the other. Table: field accuracy, exact category, title score, **$ per item / per 1,000** (OpenAI's own token counts × list price, vision + text pass), **average and p90 time**; plain-English verdict lines.
- Ground truth: all live listings, or **only listings published from Listflow** (Sel's corrected versions; eBay-app imports excluded).
- Reasoning models (gpt-5 family, o-series) get `max_completion_tokens` + `reasoning_effort: low` automatically (in `openAIPost`), so setting `OPENAI_VISION_MODEL=gpt-5-mini` later won't break analysis. **Default unchanged (gpt-4o-mini).** Prices in `MODEL_PRICES` checked Dec 1, 2026 from public lists; confirm on openai.com/api/pricing.
- How to run: Settings → Benchmark (`/benchmark`) → Listings 20 → Ground truth → Vision model blank (= current) → Compare with `gpt-5-mini` → Run. ~2 AI analyses per listing (not counted against the monthly cap). Download results to keep them.

### 3. Measurements from tape-measure photos
- Vision step now returns `tapePhotos` and a 0–1 `measurementConfidence` per value (read at the garment's edge; flat waist doubled). `src/lib/tape-measurements.ts`: only confident (≥ 0.6), plausible values fill the fields (tops: pit to pit/length/sleeve/shoulder; bottoms: waist/inseam/rise/leg opening; a flat waist that wasn't doubled is refused); 0.6–0.8 = filled and marked approx; anything else is **left blank and flagged** on the card ("Pit to pit: the tape was hard to read (55% sure) — left blank, measure it and type it in"). No tape photo = no numbers.
- "Measurements: see photos" ON: fields are still filled; only the description says "See photos for measurements." Fixtures in `src/lib/__fixtures__/tape/`.

### 4. Shipping presets by item type (ON by default)
- Settings → Shipping presets: tee 8 oz, polo 10 oz, hoodie/sweatshirt 1 lb 8 oz, jeans 1 lb 8 oz, jacket 2 lb 8 oz, plus coat, sweater, pants, jersey, shorts, button-up, hat; each with package type (thick envelope / padded envelope / box) and size. Editable, reset to defaults.
- Review cards and the draft editor show the item's package: typed values win, the preset for the detected type fills only empty fields; editable per item (`drafts.package_override`). Publish declares the item's package → else the preset → else the old estimate.
- eBay policies: Listflow lists with calculated shipping only and always sends ShippingPackageDetails; presets only change those numbers (and only to the 3 package types already sent, so the "untyped" retry still works). Flat/free policies ignore them. Note: Update on eBay for an older listing now declares the preset weight for its type (same as the editor shows).

### 5. Step timing
- Recorded in `app_events` (`timing.<step>`, level info, `detail.ms`): photo upload (per photo, browser → `/api/timings`, batched), AI grouping (per call), AI fill per item (single, batch and queue), Check with eBay, publish. Settings → App health: "How long things take (last 7 days)" with average, slowest 10% and count per step. Timing rows never appear under Recent problems; purged after 30 days like the rest.

### Checks
1,288 tests (172 files), `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed only in the sandbox build). Guard test: empty env = every automation and every modern write off.

### Sel to provide / decide
- eBay: Application Keys page → confirm `sell.listing`, `sell.listing.read`, `commerce.message`, `commerce.identity.readonly`, `sell.stores.readonly`; then reconnect with `/api/ebay/connect?scopes=modern`. Optional: eBay sandbox keys (App ID, Cert ID, RuName + sandbox seller login).
- Vercel (when ready, not now): `ADMIN_USER_IDS=6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61` to open the parity check.
- Supabase Pro (daily backups) — his decision, costs money.

## Dec 1, 2026 — `fix/description-tighten` (short, non-repeating eBay descriptions; no SKU) — based on `fix/title-quality`

### Sel's report (SKU 1750, Dave Matthews Band tee, eBay 168898531420)
"When on the setting I only put the welcome to store paragraph" but the posted description also had a "Shipping & returns" section, a heading repeating the title, an AI paragraph saying "vintage … from a concert in 2002" (the shirt says 2005) and "great casual piece for fans", "(approx.)" on every measurement, "Please see all photos" again, and "SKU 1750".

### Why "Shipping & returns" was there
It's the separate Settings card **"Shipping & returns notes"** (`app_settings.store_description_footer`), not the Store intro. Live (read-only, Dec 1): Store intro ON (444 chars, the "Welcome to our store :)!…" text), Measurements: see photos OFF, and the notes box has 303 chars saved: "Ships within 1 business day, carefully packed. / All items are pre-owned, unique, and sold as-is. Please review all photos and measurements before purchasing. / No returns. If an item arrives significantly not as described, message me and I'll make it right. / Measurements are taken flat and are approximate." His saved text was **not changed**.

### Fix
- Settings → Shipping & returns notes: says plainly it's added at the bottom of every description, shows "Included / Off / Empty", and has an **Include in listings** switch (`app_settings.store_footer_enabled`, migration **051, APPLIED to live**, additive; null = included as before). Empty box = no heading at all.
- Description body (`buildDescriptionHtml`): no heading repeating the title (eBay shows it right above); **no SKU line** (the SKU stays only in eBay's seller-only Custom label field, so inventory, pick list and dedupe keep working; older saved layouts get the SKU line and heading stripped too); the AI summary is cut to ONE factual sentence (`src/lib/description-tighten.ts`): sales talk dropped, "vintage" dropped without evidence, and a sentence with a year that isn't on the item/title is dropped rather than guessed; Details without Type (in the title) and without "Multicolor"; Measurements header says "taken flat, approximate" once (or just "Measurements" when the notes already say it), no "(approx.)" per line; Condition "Good pre-owned condition. Flaws: …" and "Please see all photos" only when neither the intro nor the notes say it.
- Repeats removed across Store intro → body → notes: a notes sentence is dropped when it only repeats a topic already covered (see photos, measured flat/approximate, pre-owned, sold as-is, ships/packed) and adds nothing concrete (numbers, "no returns", "message me" stay). SKU 1750 now keeps "Ships within 1 business day…", "…sold as-is.", "No returns…", "Measurements are taken flat…" and drops "Please review all photos and measurements…" (the intro says "See photos for details and measurements").
- Accuracy at analysis time: the vision prompt asks for one factual sentence using names/years exactly as printed (no concert/tour guesses, no "vintage" without evidence); `enrichVisionResult` runs the same check with the **printed text** as the reference (the AI's own title only when nothing is printed).
- Existing listing: nothing was sent to eBay. After this ships, open SKU 1750 → **Update on eBay** to resend the new description (the store intro is added once; running it again gives the same HTML — tested).

### Checks
`src/lib/description-tighten.test.ts` (18, the exact SKU 1750 example with Sel's real intro + notes) + updated template tests. Full suite 1,189 passing, `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed only in the sandbox build). No eBay writes.

## Dec 1, 2026 — `fix/title-quality` (titles lead with what's printed; x/80 counter) — based on `main`

### Sel's report
Tie-dye tee with a big "DAVE MATTHEWS BAND / STAND UP 2005" print, Fruit of the Loom blank tag, size M: the AI title didn't mention Dave Matthews Band.

### Why
1. The final title (`seoTitle`) was built only from item specifics, Brand first. The print (`printedText`) never reached the title, and a band isn't a Team/Player/Character, so nothing carried it.
2. `brandFirst()` moved the tag brand to the front of the AI's own title, even a blank-tee maker, and the 80-char cut then dropped the end.
3. The vision prompt asked for "Brand + … + item type" for every item.

### Fix
- `src/lib/title-subject.ts`: the **subject** = what buyers search for in the print (band/artist + tour/album + year, movie/character, team, event, place, company). From the vision step's new `subject` field, else the printed text (split into its blocks; copyright lines, URLs and tour-date lists dropped), else a Band/Artist/Movie aspect. Title Case, exact spelling, ≤ 50 chars. Knows ~40 blank-tee brands (Fruit of the Loom, Gildan, Hanes, Anvil, Delta, Jerzees, Tultex, Port & Company, Comfort Colors, Bella+Canvas, Next Level…).
- `seoTitle` (subject-led when something is printed): [real brand] Subject · Vintage/era (evidence only) · Tie Dye / Single Stitch / Double Sided / Distressed · type · Men's/Women's · size (M → "Medium") · color · Made in USA (tag only) · blank brand. Subject, type and size always stay (a too-long subject is shortened word by word); the rest is added by importance, and the blank brand is the first thing dropped. "Tour" only if printed. No subject = the old brand-first title (plain tees, jackets unchanged).
- Quality check `ensureSubjectInTitle`: any title missing the subject (the AI's own, the no-eBay path, the fallback) gets it put first, blank brand removed. If a title still lacks it (e.g. edited by hand), the card shows "Title tip: buyers search for “Dave Matthews Band” …" (subject saved in `evidence.subject`). A missing blank brand is no longer flagged; a missing real brand still is.
- `brandFirst` never moves a blank brand to the front. Vision prompt: reads all printed text front and back exactly, new `subject` field, new title rules with the DMB example.
- DMB result: "Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Men's Medium Fruit of the Loom" (79 chars).

### Title counter (Sel: no character counter when editing a title)
- `TitleCounter` ("x/80", amber from 72, red + "too long for eBay" over 80) under the title in Batch upload cards, New listing, the draft editor (also used for Edit in Listflow / Update on eBay) and the swipe review (read-only title there). All title inputs have `maxLength={80}`.
- Counted like eBay (`src/lib/title-length.ts`): trimmed, Unicode-normalised, one per character (emoji, accents and "&" count once).
- Server: `draftFieldsError` refuses a title over 80 on create and update ("Title is 85 characters — eBay allows 80."). Bulk edit already refused over-80 results.

### Checks
Tests `src/lib/title-quality.test.ts` (19: DMB tee, blank-brand displacement, long-name truncation, Tour/Vintage only with evidence, real brand + subject, quality check, Title tip) and `src/components/title-counter.render.test.ts` (4). Full suite 1,170 passing, `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed only in the sandbox build). No migration, no env change, nothing sent to eBay.

## Dec 1, 2026 — `fix/bug-hunt-2026-12` (bug hunt, data audit, "never miss an error again") — based on `fix/listed-leaves-drafts`

### How it was checked
Every pipeline read end to end in code (capture/offline → grouping → AI → review → price/floor → check → list → link → Inventory → auto-import/sync → offers/price drops → sold → ship → profit → recycle bin → settings), with extra attention to stale device copies overriding the server. Live data audited read-only (Supabase SQL). Vercel runtime errors (7 days): **none**. Supabase API errors (Nov 26–Dec 1): only 2× 404 on `sale_costs` (Nov 26, before that table existed). Advisors: security = leaked-password protection off (dashboard toggle) + 2 INFO (service-only tables, intended); performance = 3 unindexed foreign keys (fixed in 050) + unused-index INFOs (tiny tables; left).

### Bugs found (worst first)
1. **Nothing was reaching Sentry.** `NEXT_PUBLIC_SENTRY_DSN` is not set in Vercel (CLAUDE.md said it was), and the browser init lived in `sentry.client.config.ts`, which Next 16/Turbopack never loads. Fixed: own error log + App health (below); browser init moved to `src/instrumentation-client.ts`, Sentry loaded lazily only when a DSN exists. Sel must add the DSN to turn Sentry on.
2. **Recovered Batch upload could overwrite edits made on another device** (same class as the Dec 1 bug). The phone's recovered copy saved with no version, so an item edited on the Mac afterwards was silently replaced; items deleted on another device came back as "unfinished" and failed with "Draft not found". Fixed: `/api/drafts/status` returns each row's `updated_at`; recovery seeds the versions (a stale save gets a clear 409), deleted items are marked and never re-saved/re-created. Test.
3. **eBay-app edits were dropped when more than 10–25 listings changed between syncs**: the sync read only `editLimit` items and then moved its window on. Fixed: the rest is carried over (`pendingEdits`, max 500) and read first next pass. Test (30 edits → 10 + 15 + 5, none lost).
4. **A seller without an `app_settings` row could never sync or import** (all bookkeeping is `update … where user_id`, so nothing saved; import lease never taken → "busy" forever). Sel has a row; the second account doesn't (never signed in). Fixed: `ensureSettingsRow` in the sync and import readers; self-check repairs it. Test.
5. **Import crashes were silent** (`importAfterSync` caught everything and looked like "import unavailable"). Now logged to App health + server log. Test.
6. **Failed loads looked like "nothing there"**: To ship / Offers / Buyer questions showed "All caught up" once the error toast closed (a failed check read as "nothing to ship"); Sales showed a blank page; Sold/Scheduled had no Retry. Fixed: a persistent "Couldn't load … Retry" card (`LoadFailed`). Test.
7. **No per-screen error page**: a crash anywhere replaced the whole app and claimed "reported automatically". Added `src/app/error.tsx` (Retry / Reload app / Home; detects an outdated app after a deploy), global-error copy fixed. Test.
8. **Unclear messages**: timeouts and connection drops showed "Request failed with status 504" / "Load failed". `apiFetch` now gives plain sentences (timeout warns it may have finished), keeps our own server messages, and reports 5xx to App health. Test.
Checked and fine: double-tap/duplicate publish (UUID guard), link-save retries + import-copy cleanup, auth on every API route (4 public ones are intended), service worker never caches /api, 1,000-row cap (all big reads paged), money/floor rounding (existing tests), RLS on every table.

### Live data audit (read-only counts, Dec 1)
8 items (2 live, 6 drafts), 1 settings row, 1 eBay connection, 0 trash. Listed without date 0 · duplicate eBay ids 0 · duplicate SKUs 0 · drafts matching a live-but-unlinked eBay title 0 (the 6 Nov 25 drafts are not on eBay) · stale "not in Listflow" entries 0 · queued/running jobs 0 · photos referenced but missing 0 (64 referenced). Storage: 553 files / 251 MB, of which 470 in the old shared folder and ~18 unused private photos (cleanup needs `PHOTO_LEGACY_OWNER_ID`). 1 auth user (never signed in) has no settings row — left alone (the app now creates it on first use). **No rows repaired** — nothing was clearly wrong. Auto-import hasn't run yet: production got it at 08:40 UTC, after today's 08:20 cron; it starts the next time the app is opened (or tomorrow's cron), 50 eBay-app listings waiting.

### New safeguards
- **Migration 050 (APPLIED to live Dec 1, additive):** `app_events` (RLS own read/insert, 30-day retention), `app_settings.self_check_state`, 3 FK indexes. Security advisor re-run: nothing new.
- **Daily self-check** (`src/lib/self-check.ts`, in the 08:20 `snapshot-listings` cron): Listflow DB only, never eBay. Auto-repairs only unambiguous cases: missing settings row, stale "not in Listflow" entries, a draft that's live on eBay (exact title, one each side, saved in the 24 h before eBay showed it — otherwise waits for a tap), a stuck import lock. Reports duplicates, missing listed dates, stale/failed sync, import failures/pauses, overdue trash.
- **Settings → App health**: last sync, imports, the checks with one-tap Fix, recent problems in plain English. **Home** shows one line when there's a problem.
- **Browser errors**: uncaught errors/rejections, crashed screens and 5xx answers → `/api/errors` (signed-in, rate-limited, repeats dropped, tokens/emails stripped) → App health; plus Sentry when a DSN is set.

### Speed / efficiency
- **~40 KB gzipped less JavaScript on every page** (shared start-up bundle ~170 → ~130 KB gz): the Sentry SDK was in it even with no DSN; now it loads only when a DSN exists, after the page is idle.
- AI: 37 calls in November. Estimated ~$0.015–0.025 per item with gpt-4o-mini (photos ≤6 at high detail, the rest low). Note: gpt-4o-mini bills images at ~33× tokens, so a newer mini model (or gpt-4o for high-detail shots) may be cheaper *and* better — compare on the Benchmark page before switching (`OPENAI_VISION_MODEL`).
- eBay calls: a sync pass = 1 GetSellerEvents + ≤10 GetItem (app open, every 5 min) / 15 (10-min cron) / 25 (daily); auto-import ≤2,000 GetItem/day. Worst realistic day ≈ 2,000 + ~1,200 ≈ 3,200 of the default 5,000 Trading calls — fine for one seller; ask eBay for a Growth Check before adding sellers.
- Bigger ones (not done): AI timing/token logging per item; Vercel Hobby keeps 1 h of logs (a log drain or Sentry fixes that).

### Sel to do (dashboard toggles, no code)
1. Vercel → listflow → Settings → Environment Variables: add `NEXT_PUBLIC_SENTRY_DSN` (Production + Preview) = the DSN from Sentry → Project → Settings → Client Keys. Redeploy.
2. Supabase → Authentication → Password security: turn on leaked-password protection.
3. Optional: `PHOTO_LEGACY_OWNER_ID` = your user id (frees ~214 MB of old photos via Settings → Photo storage → Clean up). Delete the unused env vars `EBAY_USER_TOKEN`, `EBAY_DEV_ID`, `EBAY_OAUTH_REFRESH_TOKEN`, `EBAY_SHIPPING_*_ID`, `EBAY_RETURN_POLICY_ID`.

### Checks
1,147 tests (was 1,119), `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed only in the sandbox build, not committed). Never wrote to eBay.

## Dec 1, 2026 — `fix/listed-leaves-drafts` (a listed item must never look like a draft)

### Sel's report
Listed an item; the card stayed open as if it were still a draft; after closing and reopening the app it offered to continue the drafts and showed that item, though it was live on eBay.

### What actually happened (Supabase API logs; Vercel keeps only 1 h)
- Nov 26 13:25–13:27 UTC, Batch upload, a recovered 7-item batch from Nov 25. Item "Vtg Lacoste … 4XL" (draft 5b77e243…, SKU 1747) was saved 3× then published at 13:27:16; the server saved the link correctly (ebay_listing_id 168888305919 + ebay_listed_at). No server bug, no duplicate.
- Batch upload then kept the card fully open (only the button said "Listed!"), and its on-phone recovery copy (IndexedDB) never recorded which items were listed; it's only cleared when *every* item is listed.
- Nov 27 00:03 the app reopened Batch upload: "Recovered an unfinished batch" with all 7 items, including the listed one, and the recovery auto-save PATCHed all 7 rows again — including the listed one (stale copy saved over a live item; it also made the two-way sync think the item had local edits).

### Fix
- **Batch upload**: listed card collapses to "Listed ✓ — View on eBay" (warnings kept). Listed items are never saved again (`listedRef` guard + server guard). The recovery copy now records listed items, and on open it's re-checked with the server (`GET /api/drafts/status?ids=`): items on eBay come back as Listed, rows that already exist aren't auto-saved again, and a batch with nothing left to list isn't offered at all (banner shows the live count).
- **Server**: `PATCH /api/drafts/[id]` with `onlyIfDraft: true` (Batch upload sends it) only updates rows with `ebay_listing_id is null`; on a listed row it changes nothing and returns `200 {alreadyListed, listingId, url}`. The draft editor (no flag) can still edit live items.
- **Every publish path** (Batch upload, New listing, draft editor List/Finish-on-eBay, Drafts bulk list, the background publish queue) runs `afterListedOnEbay()` (`src/lib/listed-local.ts`): remembers the id, prunes it from the instant-paint Drafts copy, drops the Live/Home copies and the in-tab page cache, fires counts-changed + ebay-changed so open screens reload. Drafts' saved copy also hides anything listed after it was saved.
- **Auto-import reconcile** (`importOne`): besides the SKU match it now links a draft by Listflow's older auto-SKUs (`listflow-<uuid>` / `listflow<hex>`) and, with no SKU, by exact title + saved within 24 h before eBay's start time (only when exactly one draft fits). Never a second row (unique index unchanged).
- Tests: `src/lib/listed-leaves-drafts.test.ts` (18). Full suite 1,119 passing, `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed only in the sandbox build).
- No migration.

### Live data repaired (Dec 1, 09:13 UTC)
- drafts 5b77e243-5e88-4345-a691-426b0398340b (Lacoste, eBay 168888305919): already linked/Live; only `ebay_synced_at` re-set to now (was 2026-11-26 23:45:48) so the stale 00:03 re-save no longer counts as a local edit — eBay's version wins on the next eBay-side change. No other rows touched. The other 6 Nov 25 batch items were never published from Listflow (logs) and none shows in the latest sync's not-in-Listflow list, so they stay drafts; if any was listed in the eBay app, auto-import now links it.
- Sel's phone still has the old recovery copy; with this deploy, opening Batch upload re-checks it and shows the Lacoste item as Listed (or tap "Start fresh").

## Dec 1, 2026 — eBay legacy-API email, go-live prep, compliance, migration start

### The eBay email
eBay is shutting down all Traditional (XML/SOAP) APIs, including the whole **Trading API**, plus Auth'n'Auth, on **June 30, 2027** (no extensions). Listflow uses OAuth everywhere (never Auth'n'Auth), but 15 Trading calls run publishing, editing, ending, relisting, listings sync, sales/ship, offers and buyer questions. Full plan: **MIGRATION-EBAY-2027.md**. Short version: move to eBay's GraphQL **Listing API** (it manages Trading-made listings; it is NOT the Inventory API, so listings should stay editable in the eBay app), never use `bulkMigrateListing`, and finish by the end of March 2027.

### Go-live (one push): `fix/compliance-2026-12` = `feat/phase-3` (contains `feat/phase-2` and `fix/auto-import`) + one compliance commit
- Checked again today: fix/auto-import 1,021 tests, phase-2 1,062, phase-3 1,090, compliance branch 1,101. `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (Google fonts stubbed only for the sandbox build, not committed).
- Live DB: migrations 040–049 are applied (verified today: tables, the 9 newest columns, and `drafts_user_listing_unique`). **No new migration** in this round.
- Vercel production env has **none** of the automation switches set (AUTO_OFFERS / PRICE_DROPS / MARKDOWN_SALES / PROMOTED_LISTINGS / AI_ESCALATION_MODEL / PHOTO_LEGACY_OWNER_ID / VAPID / BILLING / EBAY_API_MODE). So everything that writes to eBay stays off after the push. The guard test still checks that an empty env means all off.
- Auto-import of eBay-app listings is the one thing ON by default (Sel asked for it). It only reads from eBay and writes to Listflow; turn it off in Settings → eBay.

### Compliance pass (on the go-live branch)
- **Descriptions:** `src/lib/listing-policy.ts` `sanitizeListingDescription` runs last in `finalizeListingDescription`, so it covers every send path (Verify, Add, Revise, Inventory fallback). It strips active content (script/iframe/object/embed/form/meta/link/base, on* handlers, javascript:/data: URLs, CSS @import/expression) and unlinks off-eBay links (the text stays; eBay links and images stay). Listflow's own template passes through unchanged, and running it twice gives the same result (tested).
- **Titles:** `titlePolicyIssues` adds warnings (never blocks) to the review self-check for L@@K/WOW!!/repeated symbols, another brand used as a comparison ("not Supreme", "similar to Coach"), and long ALL-CAPS titles.
- **eBay account deletion** now also clears `auto_offer_log` and `price_drop_log` (eBay-derived activity).
- **Cross-list helper:** doesn't offer eBay-hosted photo links (i.ebayimg.com), because the eBay API License Agreement forbids using eBay Content to "promote or augment any service competitive to eBay". It still prepares text only and never posts.
- **Privacy:** new "eBay data" section (what's stored and that it's encrypted, buyer addresses shown live and not stored, how to revoke on eBay, deletion on eBay's notice, not affiliated). Every processor is now listed (Sentry, Upstash when on, Resend, OpenAI voice notes, browser push, Stripe if subscribed). Cookies wording fixed. **Terms:** "eBay and other marketplaces" section (not affiliated or endorsed; follow each site's rules). Both effective Dec 1, 2026.
- Already OK (re-checked): account-deletion endpoint (signature verified), refresh tokens AES-256-GCM, OAuth-only (IAF token on Trading), scopes minimal and extras opt-in, rate limits (auto-import 2,000 GetItem/seller/day, paced), no scraping (only eBay APIs; other marketplaces are links only), Item Specifics / category / business-policy return terms enforced by readiness.
- **Bigger items (not done):** (1) Settings "Disconnect eBay" button (today: delete account, or revoke in eBay; Listflow then shows Reconnect). (2) Check the app's daily Trading call limit (Developer Analytics `getRateLimits`) or ask for an Application Growth Check before more sellers join. Auto-import backfill + sync can come close to the default 5,000/day. (3) Delete the unused Vercel env vars (EBAY_USER_TOKEN, EBAY_DEV_ID, EBAY_OAUTH_REFRESH_TOKEN, EBAY_SHIPPING_*_ID, EBAY_RETURN_POLICY_ID). (4) Have a lawyer review Privacy/Terms before opening to other sellers.

### Migration started: `feat/ebay-modern-apis` (based on the go-live branch)
- `EBAY_API_MODE=legacy|modern` (unset = legacy) plus per-call `EBAY_API_MODE_<CALL>`. Writes are locked (also need `EBAY_MODERN_WRITES=1`, and none is built). Paired calls switch together. Modern **reads** fall back to legacy on any error until 2027-06-30.
- Built and tested: GetMyeBaySelling → `sellerListingSearch` (rendered as the same `<Item>` blocks, so all 14 readers are unchanged), GetItem → `sellerListings` (LiveItem), Ship list → Fulfillment `getOrders`, buyer questions → Message API (stays off until replies move).
- `/api/ebay/connect?scopes=modern` asks for `sell.listing.read` + `commerce.message` (first check the Application Keys page).
- `ebay-api-inventory.ts`: every Trading call is marked deprecated with 2027-06-30. A test fails from April 1, 2027 for any call with no modern version.
- 1,135 tests, `tsc`/`eslint`/`next build` clean. GraphQL field names follow eBay's reference but haven't been run against eBay (no live calls from the sandbox). Verify them in a Preview deployment (reads only) before turning on.

## Nov 26, 2026 — `feat/phase-3` (scale and open the doors) — based on `feat/phase-2`

**Nothing applied to the live database; nothing sent to eBay or any other site.**

### What's done
1. **Offline capture** (Batch upload): with no signal the batch camera keeps working (photos are already kept on the phone by batch recovery / IndexedDB), uploads wait instead of burning their 3 retries, a banner says how many photos are waiting, and they upload by themselves when the connection is back. The service worker now also caches the `/batch-upload` page so it opens offline. AI analysis still needs a connection (the banner says so).
2. **Voice notes** (draft editor, under Flaws): hold to talk → OpenAI transcription (`whisper-1`; `OPENAI_TRANSCRIBE_MODEL` to change; counts 1 AI use) → measurements / flaws / era parsed locally → one-tap "Add to description / flaws". Nothing changes until tapped.
3. **Safe cross-listing helpers** (draft editor → "Cross-list to Poshmark / Mercari / Depop"): copy-ready title + description (+ Depop hashtags), photo links, and a price that keeps about the eBay net and never goes under break-even (fees: Posh $2.95 <$15 else 20%; Mercari ~10%; Depop ~3.3% + $0.45 — check current fees). Links to each site's own sell page. **No bots, no automated posting.** "I listed it on …" (migration 048) → To-ship and the Sold! alert say "Remove it from Poshmark … so it can't sell twice."
4. **Tests + monitoring**: guard test that every new automation is OFF with an empty environment (and only an exact `1` turns eBay-writing switches on); guard test that every migration 040+ is additive/re-runnable with a rollback note; public `/api/health` (200/503 + db check + version, nothing private) for an outside uptime monitor; Settings → Automation → "Server safety switches" shows which are on (never the values).
5. **Multi-seller readiness**: "Get set up" checklist on Home for new accounts (connect eBay → policies → first photo → first listing; hidden once done); LAUNCH-READINESS.md updated. Billing unchanged behind `BILLING_ENABLED`.

### Migration (NOT applied): 048 (`drafts.crosslisted_on`). All of 040→048 ran twice in one PGlite database.

### Self-review (Phase 3)
Re-read every diff (and the full main→phase-3 list of modified files: 40 existing files touched, each change additive or behind a check). Rules: no automation acts on eBay without Sel ✓ (cross-listing never posts anywhere); floor/cost respected (cross-list price ≥ break-even, tested) ✓; additive migration ✓; protected flows: batch upload only gained the offline wait/retry (uploads still go through the same `startBackgroundUploads`), the draft editor only gained self-contained panels, ship route keeps working without migrations 041/048. Found + fixed in review: Poshmark price rounding at the $15 jump (lowest price search), one render test tripped by React SSR text markers. Results: **1042 tests green (149 files; main had 913)**, `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean.

### How to resume / what's next
All three branches are in `~/Downloads/listflow` (fetched from the sandbox clone). Next candidates: eBay sandbox end-to-end tests (Playwright), helper logins (G3), staging Supabase project, eBay Growth Check, try one markdown sale + one promoted campaign by hand before turning those env switches on.

## Nov 26, 2026 — `feat/phase-2` (sell more, think less) — based on `feat/phase-1`

**Nothing applied to the live database; nothing sent to eBay.** Every automation below is OFF twice over: a Settings switch (default off) AND a Vercel env switch that must be exactly `1`.

### What's done
1. **Aging stock board** (Business → Aging stock): 0–30 / 31–60 / 61–90 / 90+ days, list value + cost tied up, per-item views/impressions, "lots of views → price problem / few views → title/photos", and what the ladder would do next. Read-only.
2. **Price-drop ladder** (Settings → Automation → Price drops; migration 045): default 30/45/60 days → 10/15/20% off the ORIGINAL price, each step once, never below cost or $0.99, always above the Best Offer floor (eBay rejects a price at/below it), needs a floor or cost, 25/run, logged in `price_drop_log`. Mode "quiet price change" (env `PRICE_DROPS_ENABLED=1`) or "eBay sale with strikethrough price, 14 days" (env `MARKDOWN_SALES_ENABLED=1` + the sell.marketing permission).
3. **Promoted listings** (opt-in; env `PROMOTED_LISTINGS_ENABLED=1` + sell.marketing): one cost-per-sale campaign "Listflow - promoted listings" at the chosen ad rate (2–20%, default 3%), Listflow items only; Settings spells out the cost ("at 3% a $30 sale costs $0.90").
4. **Views & impressions** (`/api/ebay/traffic`, Analytics traffic report, last 30 days, read-only, needs sell.analytics.readonly).
5. **Price from my own sold history** ("What did I sell these for?" under the draft price): same brand (+type/title words), real sold prices, range/typical/days to sell. "Use" only fills the box.
6. **Tax export** (Business → Taxes): CSV per year or quarter — Schedule-C-style summary straight from eBay Finances (exact cents), every eBay money line, cost of goods sold. Formula-safe cells. "Prep material, not tax advice." Sync now stamps `drafts.sold_at` (migration 047) so COGS covers the full year going forward (eBay only gives ~90 days of item-level history).
7. **AI reply drafts** on Messages: "Draft with AI" (listing facts only; never invents, never promises discounts, strips emails/phone numbers) + 5 templates. Only fills the box; Send is still its own tap + confirm.
8. **Label link**: To-ship button is now "Print label" (opens the order on eBay; eBay's label API is whitelist-only).
9. **"Sold!" phone alerts** (web push; Settings → Automation, per device): sent when the background sync sees a new sale. Needs `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (+ `VAPID_SUBJECT=mailto:you@…`), migrations 046 + 047. Dead devices are removed. "Instant" = as fast as the sync runs (5 min while the app is open, 10 min with the GitHub Action); true eBay push would need changing eBay notification settings (not done).

### Not verified against live eBay (no writes allowed during development)
Marketing API bodies (markdown sale, campaign, bulk ads) follow eBay's reference but were never sent. Keep `MARKDOWN_SALES_ENABLED` / `PROMOTED_LISTINGS_ENABLED` off until one sale/campaign has been tried and checked in Seller Hub. The quiet price-drop path reuses the same ReviseFixedPriceItem call as the existing price editor.

### Migrations (NOT applied): 045, 046, 047 (idempotent; ran 040→047 twice in one PGlite DB).
### New dependency: `web-push` (+ `@types/web-push`).
### Env vars (all optional; unset = off): `PRICE_DROPS_ENABLED`, `MARKDOWN_SALES_ENABLED`, `PROMOTED_LISTINGS_ENABLED`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

### Self-review (Phase 2)
Every diff re-read against the rules. Flags: each automation needs setting ON + env `1` (+ eBay permission for marketing) — tested both ways, and a preview can never send ✓. Floor/cost: ladder tests cover cost clamp, floor+1¢, at-floor skip, never-raise, no-compounding; sale % is re-derived so the sale price ≥ the planned price ✓. No eBay writes ✓. Additive migrations ✓. Protected flows: sync pass only gained a try/catch'd `recordSales` after classification (sync tests unchanged and green); price editor untouched (new shared `ebay-price.ts` instead of refactoring the route); Messages send path untouched. Found + fixed in review: React purity lint error (Date.now in render), circular import (Switch moved to its own file), fake DB lacked delete. Results: **1015 tests green**, `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean.

## Nov 26, 2026 — `fix/auto-import` (listings made in the eBay app come in automatically)

Base: `main` 6fd189c (= live production deploy dpl_AZFMM1Yz…, READY, no runtime errors since deploy). Sel's Home said "50 items are live on eBay but not in Listflow" with a Bring-into-Listflow button per item, "Stale listings 1018" and "1031 to do" for a 1,248-listing store.

### What's done
1. **Auto-import** (`src/lib/ebay-auto-import.ts`, `ebay-import-state.ts`, `ebay-auto-import-sync.ts`). Every live eBay listing not linked to a Listflow item becomes a linked Live item from GetItem: title, price, quantity, photos (eBay's URLs, nothing re-uploaded), category, item specifics, SKU, start date (`ebay_listed_at`), Best Offer floor (eBay's MinimumBestOfferPrice). Same path as "Edit in Listflow" (`importLiveItem` now calls `importOne`). **Read-only on eBay** (GetMyeBaySelling + GetItem only — test-enforced). Runs after every background sync pass (app open / 5 min), the daily cron and the optional external cron.
2. **Dedupe**: UNIQUE (user_id, ebay_listing_id) (migration 049) + `ON CONFLICT DO NOTHING`; SKU match links the existing draft instead of copying it; a per-seller lease stops overlapping runs; 3-minute grace for brand-new listings so Listflow's own publish links them first; and if the import still wins that race, `saveListingLink` removes the untouched import copy.
3. **First-time backfill**: resumable by design — "missing" = eBay's live list − linked − deleted, recomputed each step (80 items / 20 s per step, 3 at a time, 2,000 GetItem/seller/day cap). While the app is open the browser loops steps in the background; Home/Inventory show "Importing your eBay listings… 400 / 1,248".
4. **Settings → eBay**: "Auto-import listings made in the eBay app", ON by default. OFF = the old banner.
5. **Home**: big banner replaced by "12 new listings from eBay imported" (dismissible, opens Inventory filtered to them: `?status=live&filter=imported&since=`); real failures only, with ONE Retry. **Needs attention**: only listings that *turned* 30 days this week count as a to-do; the whole aging pile is a quiet "Aging: 1,018 listings live 30+ days · Review" line (two binary searches over the same sorted pages, no extra big calls).
6. **Everything else keeps working with imported items**: Inventory (filters; `/api/ebay/inventory` now paged), sold/ended via the existing sync, recycle bin (deleting an imported item adds it to a "don't re-import" list; Restore / Edit in Listflow undo it), SKU boxes (SKU kept), store intro (description stored exactly as on eBay; intro only on Update on eBay, idempotent — tested). **Update on eBay now sends the item's own quantity** (was always 1: would have cut multi-quantity imports to 1); two-way sync pulls quantity edits.
7. **1,000-row cap fixes** (`src/lib/db-pages.ts`): photo cleanup / trash purge / delete (deciding "unused photos" from a capped list could have deleted in-use photos once a store passes 1,000 items), SKU sequence, reconcile, inventory; auto-offers reads in chunks of 200.

### Migration 049 — APPLIED to live (Nov 26, via Supabase MCP), additive + idempotent (re-ran: no-op). 0 duplicate links before the unique index; ON CONFLICT inference checked in a rolled-back transaction. Safe with the live code (it never reads the new columns).

### Checks
1,021 tests (was 986), `tsc` clean, `eslint` 0 errors (16 warnings = main), `next build` clean (fonts stubbed only for the sandbox build).

## Nov 26, 2026 — `feat/phase-1` (roadmap Phase 1 + competitor study)

Base: `docs/roadmap` (= main `07232dc` + ROADMAP). Built in a sandbox clone, fetched back. **Nothing was applied to the live database, nothing was sent to eBay** (all eBay calls in this branch that write — offers — are behind switches that are off).

### What's done
1. **Competitor gaps** section in ROADMAP.md (Vendoo, List Perfectly, Crosslist, PrimeLister, Flyp, Closo, eBay Magical Listing, eBay's own automated offers, 2026 entrants) + priority changes.
2. **Hauls + profit** (Business screen, new nav item): log a trip, add items (grouped by day), split cost evenly or by price (to the cent; keeps hand-typed costs unless "Replace all"), profit per haul/item, sell-through, return. `src/lib/hauls.ts`, `/api/hauls`, migration 041.
3. **Storage & pick list** (reworked per Sel, Nov 26): Settings card, **OFF by default**. Off = no location anywhere; To-ship and the pick list sort by SKU, numbers as numbers (99 < 100 < 1740). On, pick a mode (change any time):
   - **SKU boxes** (Sel's setup: chronological SKUs in boxes on shelves): list boxes as SKU ranges (name + from–to; add/edit/remove; overlaps and duplicate names refused) or "Generate boxes" (start SKU, items per box, how many, name prefix). The box comes from the SKU — nothing typed per item; non-numeric or uncovered SKUs = "Unassigned". To-ship: "SKU 1740 → Box 18", sorted by box then SKU.
   - **Bins / racks**: a typed "Storage location" per item in the editor; sorted by location then SKU.
   - **SKU only**: no field; sorted by SKU.
   Stored per seller in `app_settings.storage_settings` (added to migration 041, file renamed `041_hauls_and_storage.sql`); missing column = off. `src/lib/storage-locations.ts` (replaces `bins.ts`), `/api/settings/storage`, `StorageSettings.tsx`.
4. **Automatic offers to watchers** — OFF by default, three locks: env `AUTO_OFFERS_ENABLED=1`, Settings → Automation switch, item opt-in (or "all live items"). Never below floor, cost or $0.99 (smaller % or skip); items with no floor and no cost are skipped; min days listed + repeat window; 50/run; logged in `auto_offer_log`. Runs from the daily `snapshot-listings` cron. "Preview what would be sent" in Settings is read-only. Warns about eBay's own automated offers. `src/lib/auto-offers*.ts`, migration 042.
5. **AI**: reads up to 24 photos/item (was 16); batch upload waits longer instead of dropping still-uploading tag shots. **Learn my fixes** (OFF by default, migration 043): repeated corrections (2+) on brand/color/material/style/pattern/type/neckline/sleeve/fit are applied to new results (fields, specifics, brand in title); list/forget in Settings. **Hard-item escalation**: env `AI_ESCALATION_MODEL` (e.g. `gpt-4o`; unset = off) re-reads items whose brand/size weren't read from a tag or that look vintage.
6. **Photo storage**: diagnosed live — 470 files / 214 MB in the old shared `photos/public/` folder (Jun–Aug, before per-seller folders) that no sweep looked at; 180 unused files / 78 MB in the seller folder; 18 unused in `photos-private` (never swept). Fix: orphan sweep covers both buckets; old folder only when env `PHOTO_LEGACY_OWNER_ID` = Sel's user id, only unused by any seller and 30+ days old; Settings "Check storage" (preview) + "Clean up now"; every run logged. (Why the 180 weren't removed by the existing sweep couldn't be proven — Vercel Hobby keeps 1 h of logs; most likely the sweep hadn't run since "unused photos" was switched on. The new preview shows it.)
7. **Migration 025**: live check shows its index exists but `sale_costs` doesn't (half-ran; its `create policy` lines aren't re-runnable). **040** replaces it (idempotent).
8. **eBay permission upgrade**: refresh asks only for granted scopes (`granted_scopes`, migration 044; unknown = original 5) and falls back to the original 5 if refused. Settings shows "Reconnect eBay to unlock" (`/api/ebay/connect?scopes=extended`: + sell.marketing, sell.analytics.readonly, sell.fulfillment). Cancelling on eBay changes nothing.

### Migrations (NOT applied) — 040, 041, 042, 043, 044. All idempotent (verified by running each twice on PGlite), additive, rollback notes inside.

### Env vars (all optional; unset = feature off)
`AUTO_OFFERS_ENABLED=1` (real sends), `AI_ESCALATION_MODEL=gpt-4o`, `PHOTO_LEGACY_OWNER_ID=<Sel's user id>`.

### Migration review before applying (Nov 26)
Checked live (read-only, Postgres 17.6): none of the new tables/columns exist yet; only 025's `drafts_user_listing_idx` does (040 skips it). Fixes: 041 `drafts.haul_id` has no foreign key (so a recycle-bin restore can't fail on a deleted haul; deleting a haul unlinks its items first); 046 push subscriptions are unique per seller+device.

### Self-review (storage rework, Nov 26)
Off by default checked by tests (defaults, missing column, junk settings all = off and no location; editor field hidden unless Bins/racks; render test of the Settings card). Range lookup (edges inclusive), overlaps, duplicate names, generate helper, numeric SKU sort and per-mode pick-list order are unit-tested. Ship route reads the setting with its own query, falls back to off. 986 tests on phase-1, `tsc`, `eslint` (0 errors, 16 warnings = main), `next build` all clean.

### Self-review (Phase 1)
Re-read every diff against the rules: flags default OFF (offers: env + setting + opt-in; learn fixes; escalation; legacy sweep; extended scopes opt-in) ✓ · floor/cost enforced in the planner and re-checked by tests (floor, cost, 5% minimum, no-floor skip, rounding down) ✓ · no eBay writes during development; preview is read-only ✓ · migrations additive + idempotent ✓ · today's flows: draft save only gained a read-before-save for learnable fields and a post-response record (errors swallowed); new columns are saved through a separate endpoint so a missing migration can't break saving; ship route's bin lookup falls back without the column; callback falls back without `granted_scopes` ✓. Found + fixed during review: nav test expected the old link list; offer price now rounds DOWN for the floor check; haul split keeps hand-typed costs and splits only the remainder. Results: **974 tests green (was 913)**, `tsc` clean, `eslint` 0 errors (16 warnings, same as main), `next build` clean (sandbox build stubs Google Fonts in a throwaway copy, not committed).

### How to resume
Branch `feat/phase-2` starts from `feat/phase-1`. Work in a clone (`git clone ~/Downloads/listflow`), `npm ci`, run `npx vitest run`, `npx tsc --noEmit`, `npx eslint .`, build.

## Nov 25, 2026 — `feat/upgrade-v2b` (upgrade v2, rebuilt on today's fixes)

Base: `fix/settings-intro-layout` (46093a9 — newest; contains origin/main 8fb4acd, which GitHub confirmed is main's tip). The 5 commits from `feat/upgrade-v2` cherry-picked with **no conflicts**; today's price/floor fields, size mapping, store-category reset, unlock-after-error, store intro and Drafts integrity are untouched (their tests all pass). Built in a sandbox clone and fetched back (the mounted .git can't delete lock files; stale locks were moved to `.git/junk-to-delete/` — safe to `rm -rf`).

Status: all done. 913 tests green, `tsc` clean, `eslint` 0 errors, `next build` clean (sandbox build used a temporary system-font stub for layout.tsx because Google Fonts is unreachable here; not committed).

### What's in it
1. **Inventory** — one screen, Draft / Scheduled / Live / Sold / Ended filters; `/drafts`, `/store`, `/store/scheduled` redirect with filters kept.
2. **Background eBay sync** — app-wide agent every 5 min while open (read-only GetSellerEvents/GetItem); `/api/cron/ebay-sync` for every seller (CRON_SECRET), run by `.github/workflows/ebay-sync.yml` every 10 min — OFF until repo variable `EBAY_SYNC_ENABLED=true` + secret `CRON_SECRET` are set (Vercel Hobby crons are daily only; the daily `snapshot-listings` cron also runs a sync pass). eBay push notifications were not added (would need SetNotificationPreferences, a write to the eBay account).
3. **Finish on eBay** — main button for unpublished drafts; first use opens the explainer (scheduled listing → eBay app Selling → Scheduled; the eBay Drafts tab can't be filled by outside apps).
4. **Recycle bin** — delete = 7 days in `draft_trash` with Undo / Restore; daily cron purges row + photos; falls back to permanent delete until migration 037 is applied.
5. **"Synced with eBay X min ago"** + "live on eBay but not in Listflow" alert (Inventory + Home).
6. **eBay deprecations** — checked eBay's deprecation page 2026-11-25: **GetMyeBaySelling is NOT deprecated and has no date.** Deprecated Trading calls (GetOrders, CompleteSale, GeteBayDetails → 2027-06-30; discount profiles → 2027-01-30) are not used by Listflow. `src/lib/ebay-api-inventory.ts` + its test fail the build if code ever uses a deprecated call or a used call gets within 6 months of shutdown. Eventual replacement for GetMyeBaySelling/GetSellerEvents is the GraphQL Listing API `sellerListingSearch`; not switched now (not required, can't be verified without live eBay calls).
7. **Plans + Stripe (TEST MODE), OFF by default** — `src/lib/billing/*`, `/api/billing/{status,checkout,portal,webhook}`, `/membership`. Free (manual listing) / Pro $29 / Power Seller $59 / helper seats $10 each (proposal). Gated when on: AI (analyze, group photos, specifics, pricing, dividers), bulk (analyze-batch, batch-jobs, jobs/enqueue), auto-sync. Off = no DB read, nothing changes. Owner exempt via `BILLING_EXEMPT_USER_IDS`. Live keys refused (`sk_live_` → error), live-mode webhook events ignored. Helper seats are billed/recorded only — helper logins don't exist yet.
- **Rate limiting** — `src/lib/rate-limit-policy.ts`: needs `RATE_LIMIT_ENABLED=1` AND Upstash vars; per-IP per-min auth 30 / AI 120 / bulk 300 / general 600; cron, worker, webhooks, photo proxy never limited; fails open.

### Migrations (NOT applied)
- `037_draft_recycle_bin.sql` (was 035 on feat/upgrade-v2), `038_ebay_sync_state.sql` (was 036), `039_billing_subscriptions.sql`.

### Env vars the code no longer reads (grep 2026-11-25; listed for removal after approval, NOT deleted)
EBAY_RETURN_POLICY_ID, EBAY_SHIPPING_CALCULATED_ID, EBAY_SHIPPING_FREE_ID, EBAY_SHIPPING_HEAVY_ID, EBAY_OAUTH_REFRESH_TOKEN, EBAY_USER_TOKEN, EBAY_DEV_ID.

## Nov 25, 2026 — `fix/settings-intro-layout` (cleaner Store intro card)

Sel: the Store intro card was wordy and repeated the text. UI only, no data/API changes.
- Store intro: title + On/Off switch on one row, one-line subtitle "Shown at the top of every eBay description." Auto-growing textarea (whole text visible, no inner scroll). Character count only near the 2000 limit. Save is disabled until something changes, then turns into "Saved ✓"; flipping the switch also saves unsaved text. Off dims the editor and mock.
- The duplicated preview is replaced by a compact mock of eBay's Description: "eBay · Description" → highlighted "Your store intro" (skeleton lines) → "Item details & measurements" → "Shipping & returns". "Preview full description" opens a sheet with the real rendered intro (same escaped markup eBay gets) and the shipping notes.
- Same pattern on "Measurements: see photos" (switch in the title row, one-line subtitle) and "Shipping & returns notes" ("Shown at the bottom of every eBay description.", auto-grow, same Save row).
- New `src/components/SettingsTextCard.tsx` (AutoGrowTextarea, SaveRow, EbayDescriptionMock); `SettingsSection` takes an optional `action` for the title row. Render test `settings-text-card.render.test.ts`. 856 tests green, `tsc` + `next build` clean.

## Nov 25, 2026 — `feat/store-intro` (Store intro on every listing + "Measurements: see photos")

Asked by Sel: stop pasting the same welcome paragraph into every eBay listing. Write it once in Settings; it goes at the very top of eBay's item Description (where he was pasting it), exactly as typed.

### What changed
- **Settings → "Store intro (added to every listing)"** (new card, styled like Shipping & returns notes): On/Off switch, textarea (prefilled with a default only when nothing is saved), Save, character count, and a small "Where it lands on eBay" preview (intro → item details → Shipping & returns). Turning it On also saves the text on screen.
- **Settings → "Measurements: see photos"** (switch, default Off). The AI *does* add a measurement list to the description ("Measurements (taken flat)" from the tape-measure photos, built in `buildDescriptionHtml`). On = that list is replaced by "See photos for measurements." Item specifics (Chest Size etc.) are unchanged.
- `src/lib/store-intro.ts` (new, pure): `finalizeListingDescription` runs last on every description sent to eBay — Trading Verify + Add (`buildItemForDraft` → `publishDraftTrading`/`verifyWithFixes`), "Update on eBay" (`reviseDraftListing`), and the Inventory fallback (`upsertInventoryItem`). Intro is the first thing in the Description, above the title; Shipping & returns stays at the bottom.
  - Text kept line for line: each newline → `<br>` (blank lines stay blank), HTML-escaped, never reworded, never truncated (length is checked on save: max 2000; the API rejects longer rather than cutting). Sent in CDATA as before; plain `<p>`/`<br>` with inline styles, so it reads as normal text in the eBay app.
  - Idempotent: wrapped in `<!--lf-store-intro--><div class="lf-store-intro" data-lf="store-intro">…</div><!--/lf-store-intro-->`; any existing block is removed before inserting (so re-publish/revise never doubles it, and editing the intro replaces the old one). If the text is already present unmarked (hand-pasted, or eBay stripped markers) nothing is added; a hand-pasted copy in a plain draft description is removed from the summary so it isn't shown twice. eBay-made descriptions get the block first too.
  - Never saved into `drafts.description`.
- Review cards (Batch Upload, New listing, Draft editor, swipe Review) show only a subtle "+ Store intro will be added when listed" line (tap to preview) — `src/components/StoreIntroHint.tsx`, one shared `/api/settings` fetch per page.
- `GET/PATCH /api/settings`: `storeIntroEnabled`, `storeIntroText`, `measurementsSeePhotos`, read/written separately from the other settings so a database without migration 036 still loads/saves everything else (saving the intro then says "database update pending"). Publishing reads them separately too (missing columns = no intro, publishes normally).
- Tests: `store-intro.test.ts` (Sel's exact text: Description starts with it, every line + blank line + ":)" kept, no cutoff, idempotent, markers stripped by eBay, hand-pasted copy, see-photos swap), `trading-publish.test.ts` (Verify/Add/Revise send it at the top once), `store-intro-hint.render.test.ts`. 850+ tests green, `tsc` + `next build` clean.

### Migration (not applied)
- `supabase-migrations/036_store_intro.sql` — three additive columns on `app_settings` (`store_intro_enabled` bool default false, `store_intro_text` text, `measurements_see_photos` bool default false). Same per-user row/RLS as `store_description_footer`.

## Nov 25, 2026 — `fix/size-category-validation` (Lacoste polo: Size "9", frozen card, wrong shelf)

Reported: a Lacoste polo tagged "9" failed to list with `"9" is not a valid value for Size … (code 21920468)`, the batch card then couldn't be edited, and the item had been put on the "Outerwear & Coats" store shelf.

### Root causes (checked against the live draft row `5b77e243…` and the cached eBay metadata)
1. **Invalid Size.** eBay's Taxonomy metadata for Men's Polos (185101), T-Shirts (15687) and Coats (57988) marks `Size` as **FREE_TEXT** (84 listed values), so Listflow kept the AI's raw tag value. eBay's listing API actually enforces the list. Nothing translated brand sizing (Lacoste 9 = 4XL).
2. **Frozen card.** Every field on a Batch Upload card was `disabled={saveStatus === "saved"}`. "List on eBay" saves the draft first (→ "saved"), so when eBay rejected the listing the card stayed locked with no way to fix and retry.
3. **Wrong shelf.** The eBay category was right (Shirts > Polos); the *store* category was wrong. Store-category choices are kept per item **position** and were never cleared between batches (discarding a recovered batch kept them; the recovery snapshot re-saved them), so item #1 of the new batch inherited an earlier item #1's "Outerwear & Coats". The free keyword matcher also couldn't put a polo anywhere (it needs every word of "Tops, Tees & Sweaters" in the title), so nothing replaced the stale pick, and nothing checked the shelf against the item.

### What changed
- `src/lib/size-mapping.ts` (new): `strictDefs`/`effectiveMode` treat eBay's clothing **Size** list as selection-only; `mapTagSize` maps Lacoste 1–10 (2XS…5XL), XXL-style letters, "Large", "SMALL 36-38", "L/G", "IT/EU 50", collar sizes. Unmappable sizes are left blank → "Needed to publish", never sent raw.
- `mergeAspects` (all analyze/review/publish paths) applies the above using the item's Brand; `fetchAspectDefs` returns strict defs; `SpecificsEditor`/`AspectPicker` apply them to older saved analyses too.
- Publish: `buildPublishAspects` reports `rejected` values; `verifyWithFixes` refuses before calling eBay with `"9" is not a valid value for Size. Pick one of eBay's values (e.g. …)`. Mapped brand sizes keep the tag size: title `Size 9 (4XL)` (if ≤ 80 chars) and description `Size: 4XL (tag: Lacoste size 9 = 4XL)`.
- `src/lib/listing-problems.ts` (new): `aspectProblems` (pre-post check against the category's metadata) and `parseEbayFieldErrors` (eBay error text → field). Readiness gets `invalidSpecifics` and `storeCategoryIssue` blockers.
- Batch card: locked only while saving/listing or once listed (`src/lib/batch-card-state.ts`); a failed List drops "Saved" back to "Backed up"; edits re-enable Save; the field eBay named is outlined red, scrolled to and offered one-tap valid values. New **Check with eBay** button (VerifyAddFixedPriceItem — nothing listed). Per-item state is reset on a new batch / discard.
- Categories: `categoryFits` now rejects a top in Coats/Jackets/Vests and outerwear in Polos/T-Shirts/Dress Shirts; `consistencyIssues` flags Type vs category (Type "Polo" in Coats). Store shelf: kind-based fallback (polo → "Tops, Tees & Sweaters", jacket → "Outerwear & Coats"), `storeCategoryConflict` flags/blocks a polo on an outerwear shelf, and conflicting stale picks are replaced automatically.
- Tests: `size-mapping`, `listing-problems`, `batch-card-state`, `polo-category`, extra `trading-publish` cases (pre-flight never calls eBay; Lacoste sent as 4XL). 830+ tests green, `tsc` + `next build` clean.

### Notes / limits
- Only brand charts we're sure of are mapped (Lacoste). Other bare numbers are left for the seller.
- Changing the eBay category already reloads that category's aspects via `/api/ebay/specifics-refill`; values are re-validated against the new list (strict Size included).
- No migration. No data was changed.
