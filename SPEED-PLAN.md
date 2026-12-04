# Listflow speed + profit plan (Dec 3, 2026)

Planning only. No code changed, nothing deployed, nothing sent to eBay, no database writes (Supabase was read with SELECTs only). Branch: `docs/speed-plan`, based on `main` (254a6c5, the commit that's live).

**Goal (Sel, Dec 3):** list faster and more efficiently than any other app, spend as little time in the app as possible, **and** make more profit per item. Every item below is scored on both.

Effort: **S** = under half a day · **M** = 1–2 days · **L** = 3+ days.

---

## 0. The short version

1. **Listflow isn't being used to list yet.** Of 1,196 items, **1,188 were made in the eBay app** and imported; only **8** were made in Listflow (all before Dec 1). The step-timing log that went live Dec 2 has **0 rows**, because no item has been analysed or listed since. So the "baseline" below is worked out from the code and the Nov estimates, not measured on Sel's phone. **Phase 0 is one real timed session** (30 items), and nothing else ships until we have those numbers.
2. **Estimated today (Listflow batch flow): ~55–90 s of Sel's time and ~10–16 taps per item**, plus ~8–12 s per item of waiting he can't skip. The biggest costs: reviewing each card (30–60 s), the analysis → pricing → publish steps running one after the other in the browser (the phone has to stay open), and SKU marker photos not being split out automatically (his marker setting is **off**).
3. **Biggest profit leak found:** 537 of 1,189 live listings (**45%**) are more than 90 days old; only **92 (8%)** have a Best Offer floor; **0** have a cost; every automation that's already built (offers to watchers, price-drop ladder, smart relist, promoted) is **switched off**. That's money sitting still, and it costs Sel time every week to manage it by hand.
4. **Code health: nothing broken.** 1,455 tests passing (194 files), `tsc` clean, `eslint` 0 errors (16 warnings, the same as before), the live build of this exact commit is READY on Vercel, 0 runtime errors in the last 7 days. There are **11 risks** in the listing pipeline (section 3), mostly iPhone memory and "only works while the page is open".
5. **Plan:** Phase 1 (about 1 week) gets an item to **~25–35 s and ~5 taps**. Phase 2 (about 1–2 weeks) gets it to **~10–15 s and ~2–3 taps** and runs offers, markdowns and relists without Sel. Phase 3 gets it to **~6–10 s** for items that come out Ready (~12 s on average). In a week of ~50 items that's roughly **1.7–2.3 h a week now → about 30–40 min after Phase 2** (listing plus after-sale work).

---

## 1. What the live data says (read-only, Dec 3)

| Fact | Number | Why it matters |
|---|---|---|
| Items made in Listflow vs the eBay app | 8 vs 1,188 | Sel's real "competitor" today is the eBay app he already uses. Listflow has to beat it on time per item, or he won't switch. |
| Step-timing rows (`app_events` `timing.*`) | 0 | Timing went live Dec 2 04:03; no batch has run since. |
| AI calls in December | 1 | Same reason. |
| Server job queue (`batch_jobs`, `listing_jobs`) | 0 rows ever | "Analyze in the background" and the swipe review on /batches have never been used. |
| Photos per item (live) | 8.6 average | With more than 6 photos, every item pays for an extra "tag finder" AI call before the main read. |
| Stored photo size (Nov 25 batch, 47 photos) | 439 KB average | That's 1024 px saved twice as JPEG (0.75, then 0.85 after auto-fix). Bigger uploads than needed, and the photos are still small for eBay zoom (eBay recommends 1,600 px). |
| Live listings: median / average price | $32.49 / $49.70 | Each 1% of price or sell-through is worth about $0.30–0.50 per item. |
| Live listings older than 90 days | 537 (45%) | Stale stock is where offers, markdowns and relists pay off. |
| Live listings with a Best Offer floor | 92 (8%) | Without a floor, auto-offers and floor-safe markdowns can't run. |
| Items with a cost entered | 0 | Profit per item, haul ROI, the pricing coach "never below cost" rule and taxes are all running blind. |
| Item specifics per live listing | 17.1 average (10th percentile 10) | Good. Not the bottleneck. |
| Titles | 76 characters average; 10 under 60 | Good. |
| Automations | auto offers, price drops, promoted, smart relist, bundle offers, learn-my-fixes, history: **all off** | Built and tested, never turned on. |
| SKU marker auto-split (`auto_detect_item_dividers`) | **off** | Sel shoots a numbered SKU card per item, but the app doesn't look for it, so he has to tap each marker photo (or the marker ends up as a listing photo). |
| eBay edit-sync backlog (`pendingEdits`) | ~200 item ids waiting | Edits made in the eBay app take days to reach Listflow when it isn't opened (10 per pass while the app is open, 25 per daily cron). |

---

## 2. Baseline: the listing flow, screen by screen

Batch of 30 items, ~9 photos each (8 item shots + 1 SKU card), iPhone PWA on Wi-Fi or LTE. **"Attention"** = seconds Sel is looking at or tapping the screen. **"Wait"** = machine time he can't skip. All numbers are estimates from the code, to be replaced by Phase 0 measurements.

| # | Screen / step | What happens in the code | Attention/item | Wait/item | Taps/item | Does Sel need to be there? |
|---|---|---|---|---|---|---|
| 1 | **Capture** (iPhone camera, outside the app) | — | (30–60 s shooting; not counted below) | — | — | Yes, but the shots could be checked as he takes them (tag? back? tape?) |
| 2 | **Pick photos** | FileReader reads the full-size photo as a base64 string → canvas resize to 1024 px q0.75 → auto-fix decodes it again and re-saves at q0.85 → upload (4 at a time, 3 retries). The original is uploaded too when the fix changed it. | ~1 s (3 taps per batch) | ~1–2 s (compression overlaps with upload) | 0.1 | Only to pick |
| 3 | **Group** | Marker detection is off → groups by the pauses between shots (AI only for unclear pauses). The SKU card stays in the item, and the SKU isn't filled in, unless Sel taps the card as a divider. | ~6–10 s (tap the marker, check the groups, type the SKU) | 0–2 s | 2–5 | **No**: the SKU card can be found automatically |
| 4 | **Analyze & price all** | Per item, one after the other: tag finder (low detail) → vision (≤6 photos at full detail, gpt-4o-mini, max 2,000 output tokens) → eBay category + item-specific lists → Pass B text fill. 6 items at a time. Learned fixes, history, the AI-usage check and the eBay connection are re-read **for every item**. **Pricing (Browse image + text search) and the store-category AI call start only after the whole batch is done**, 3 at a time. | ~0 (watching) | **~5–8 s** (about 15–25 s of work per item, spread across 6 at a time, plus the pricing stage afterwards) | 1 per batch | No, but today the page has to stay open |
| 5 | **Review cards** | One long card per item: title, price, floor, condition, size, brand, specifics, store category, package, warnings. "Ready" (confidence ≥ 80, nothing blocking) is shown, but Sel still opens and scrolls every card. | **30–60 s** | — | 4–8 | **Only for flagged fields** (~30–40% of items, guessed until Phase 0) |
| 6 | **Price / floor** | The suggestion comes from active (asking) prices, not sold prices. The floor defaults from the price, but most live items have none. | 5–10 s (inside review) | — | 1–2 | Only when the price is uncertain |
| 7 | **Check with eBay** + **List** (or **List all Ready**) | VerifyAdd → AddFixedPriceItem through the browser queue, 2 at a time, ~5–10 s each. Pauses when the app is closed. | ~2 s | ~3–5 s | 1–2 | No (an approval tap at most) |
| | **Total per item** | | **~45–80 s** | **~8–15 s** | **~10–16** | |

**Baseline: ~55–90 s and ~10–16 taps per item → ~45–75 min for a 50-item week** (best guess 60 min), with the phone open the whole time.

**After the sale (per week, ~50 listings a week and current sales; estimate, measured in Phase 0):** offers and counters by hand (~10–20 min), buyer questions (~10–15 min), price cuts and relists on old stock by hand (~15–30 min, or not done, which costs profit), shipping (labels on eBay; ~1–2 min per order), bookkeeping/costs (not done; ~0 min now, but profit is unknown). **≈ 40–75 min a week**, plus the profit lost on the 45% of listings that are stale.

> Weekly pace: 1,189 live listings since the oldest, Jun 16, 2026 ≈ 24 weeks → **~50 new listings a week** (more, really, since sold items aren't counted).

### Bottlenecks, ranked (time × how often × profit)

1. **Card-by-card review (30–60 s, every item).** "Ready" exists but doesn't skip the card. The AI also doesn't learn from Sel's edits yet (learn-my-fixes is off, 0 corrections recorded).
2. **Steps run one after another, and only in the browser.** Analysis waits for grouping, pricing waits for the whole batch, publishing waits for review, and everything stops when the phone locks. The server queue that fixes this exists but isn't the default (0 jobs ever).
3. **The SKU card isn't split out automatically** (setting off) → 2–5 taps per item, and a risk that the card becomes a listing photo.
4. **Each item's AI chain is serial and slow:** tag finder → vision → category → Pass B, plus 4 database reads per item. gpt-4o-mini bills images at roughly 33× tokens, so 6 full-detail photos are about 150k input tokens (≈ 2¢) and they're slow to process.
5. **Pricing from asking prices**, few floors, no cost. Slower decisions per item and more stale stock (45% over 90 days).
6. **Photo pipeline:** 4 decodes and 2 JPEG saves per photo, base64 strings held in memory, ~440 KB uploads, and the original uploaded as well. It's slower on LTE, risks iPhone memory with big batches, and the 1024 px photos are still under eBay's zoom size.
7. **After-sale work is all by hand** even though the automations are built.

---

## 3. Code health check (Dec 3)

| Check | Result |
|---|---|
| Test suite (`vitest run`) | **1,455 passed, 194 files**, 0 failed (18 s). The only error was the sandbox failing to write vitest's cache file, not a test. |
| Type check (`tsc --noEmit`) | **clean** |
| Lint (`eslint .`) | **0 errors**, 16 warnings (`react-hooks/set-state-in-effect`; same 16 as main since Nov) |
| Build | Local `next build` **couldn't finish in the sandbox** (out of disk; Google Fonts blocked). The production build of this exact commit (`254a6c5`, dpl_2g1b73FE…) is **READY** on Vercel. |
| Vercel runtime errors (7 d) | **none**. Runtime logs: Hobby keeps only 1 h, so older detail isn't available. |
| Sentry | Not checked. No Sentry access from here, and NOTES (Dec 1) says `NEXT_PUBLIC_SENTRY_DSN` still has to be added by Sel. The app's own App health log has **0 errors** (only `ebay.shadow.*` comparison warnings, which are expected). |
| Supabase security advisors | Leaked-password protection off (WARN, a dashboard toggle) + 2 INFO (service-only tables, on purpose). Same as Dec 1. |
| Supabase performance advisors | 12 unused-index INFOs only (tiny tables). Nothing to do. |

**Nothing is broken.** Risks in the listing pipeline, worst first:

| # | Risk | Where | Effect | Fix (in plan) |
|---|---|---|---|---|
| R1 | Analysis, pricing and publishing run **in the browser**; iOS pauses a page that's in the background or locked | batch page, `publish-queue.ts` | A batch stalls when Sel switches apps; the server queue exists but isn't the default | P2-1, P2-2 |
| R2 | **iPhone memory** on big batches: full-size photos read as base64 (12 MP HEIC/JPEG → 4–7 MB strings), 4 canvas decodes at once (~48 MB each), every photo kept as a base64 string in React state (500 photos ≈ 75–200 MB) | `resizeImage`, `compressFiles` | Safari can reload the tab mid-batch (the recovery copy helps, but time is lost). **Never tested on a device at 500 photos.** | P1-5 |
| R3 | **Marker photos with detection off:** grouping by pauses keeps the SKU card inside the item | `handleGroupPhotos` → `tryTimeGrouping` | The card can end up as a listing photo, and the SKU is left blank | P1-1 |
| R4 | **Pricing and store category wait for the slowest item** in the batch | `handleAnalyzeBatch` → `fetchPricingForAll` | The first items can't be finished early; one stuck item delays everything | P1-2 |
| R5 | **4 database reads per item** (learned rules, history ≤300 rows, AI usage, eBay connection) because each item is its own request | `/api/analyze-batch` | ~0.3–1 s per item, more Supabase load | P1-3 |
| R6 | **Double JPEG save + originals uploaded:** ~440 KB per photo, up to 2 uploads per photo | `enhancePhoto` (q0.85 on an already-compressed image) | Slower uploads on LTE, storage grows | P1-5 |
| R7 | **Prices from asking prices** (Browse), not sold | `pricing-suggest.ts` | Overpricing → stale stock (45% over 90 d) | P1-6 |
| R8 | **Sync backlog of ~200 eBay-app edits** drained 10–25 per pass | `ebay-auto-sync.ts` `planEdits` | Listflow can show old titles/prices for days. Refresh has a conflict check, so nothing is overwritten. | P2-6 |
| R9 | A retried upload uses a new random file name | `storage.ts uploadThumbnail` | Orphan files on flaky networks (the cleanup removes them). Minor. | P1-5 |
| R10 | `batch-upload/page.tsx` is **4,125 lines** with ~60 pieces of state | batch page | Every speed change here is risky | P3-4 (split it while doing P1/P2, with tests) |
| R11 | **No real timing data** + Vercel Hobby (1 h of logs, 60 s function limit, non-commercial terms) | infra | Can't prove speed-ups; long AI chains are close to 60 s on 24-photo items | P0, P2 |

---

## 4. How the competition lists (Dec 2026)

There's no independent speed test of these tools. The speed claims below come from the vendors themselves; treat them as marketing.

| Tool | How it lists fast | Where it's slow or weak | Lesson for Listflow |
|---|---|---|---|
| **eBay Magical Listing** (app + Seller Hub bulk), free | Photo → AI title/category/specifics/price in "seconds". The bulk tool turns hundreds of photos into drafts at once. Visual identification added Nov 11, 2026. eBay says ~50% fewer steps; 800k listings a day come from its AI features. | The bulk tool needs **the same number of photos per draft**. Clothing sizes are often wrong or "not supported" (forum complaints; some listings hidden or removed after the 2026 size rules). Fixes are slow. No profit, aging, offers logic or haul cost. | **This is what Sel actually uses.** To win, Listflow has to be faster per item **and** right on size/brand/tags, so there's less to fix. |
| **Vendoo** (~$30+/mo for AI + bulk) | Bulk actions, crosslisting, AI on the paid plans | AI is basic (works from what you type); 240-item bulk cap on Growth; bulk edits go live only after a relist (per a competitor) | Bulk without a cap, AI that reads tags |
| **List Perfectly** (~$29–249/mo) | Batch, Bundle and Sequential AI bulk modes; AI assistant | Desktop + extension; auto-delist only on the top tier | Phone-first, server-side |
| **Crosslist** (~$30/mo + $4.99 for AI) | One universal form, AI from an image, bulk AI | Fills forms in a browser extension; generic AI | Vintage-tuned specifics and sizes |
| **Flyp** (~$9/mo) | Cheap crosslisting + Poshmark bot | Little or no AI listing, desktop Chrome only | — |
| **PrimeLister** | Bulk relist/delist, scheduling | No AI listing (per Crosslist), desktop extension | Server-side relist (built, off) |
| **Closo, Nifty, FlowLister, SellOut, Sell AI, Lista** | Claims run from "under a minute" to "~3 min per item", crosslisting in "2 min instead of 20" | Unverified; generic snap-and-list; no batch grouping | Claims to beat: under 60 s. Listflow's target is **under 20 s of attention** |
| **Reeva, OneShop** | Not enough public information found | — | — |

**Where they win:** one photo → draft with no setup; crosslisting; eBay's bulk tool handles hundreds of photos.
**Where they're slow or wrong:** fixed photos per draft, wrong clothing sizes, generic AI that needs rework, desktop extensions, and nothing after the listing (offers, markdowns, profit). **Listflow's opening:** batch capture with automatic SKU split, AI that reads tags (fewer fixes), auto-approve of confident items, and server-side automation after the listing.

---

## 5. The plan

Columns: **Saves** = Sel's seconds/taps per item · **Min/wk** = minutes a week saved at ~50 items a week · **Profit** = expected effect on price, sell-through or fees · **Verify** = how we prove it (tests + metrics). Order: items that save time **and** add profit first.

### Phase 0: measure first (1 day, S, no risk)

| Item | Why | Verify |
|---|---|---|
| P0-1 **One timed real session**: 30 items through Batch upload (Sel), Copy timings + App health "How long things take" | Replaces every estimate above | Numbers pasted into this file |
| P0-2 **Review instrumentation**: per item, time the card is open, taps, and **which fields Sel changed** (a diff of AI value vs saved value) → `app_events` `timing.review` + `ai_corrections` | Shows exactly which fields the AI gets wrong, which feeds learn-my-fixes and the auto-approve threshold | Tests on the diff function; a dashboard row |
| P0-3 **Same 10 items in the eBay app vs Listflow** (Sel, stopwatch) | The real competitor | Side-by-side table |

### Phase 1: biggest wins (≈1 week). Target: **~25–35 s, ~5 taps per item**

| # | Item | Saves | Min/wk | Profit impact | Effort | Risk | Verify |
|---|---|---|---|---|---|---|---|
| P1-1 | **Automatic SKU split:** turn on marker detection by default for Sel; read the number on the card with a cheap low-detail call **while uploading** (thumbnails, in parallel), drop the card from the listing photos, prefill the SKU. A "missing marker?" warning when an item has more than 14 photos. | 6–10 s, 2–5 taps | 5–8 | No SKU card as a cover photo (cleaner listings); the SKU always matches the bin → no lost items | S | Low (manual divider tap stays as a fallback) | Fixture batch with markers → 100% split; P0 vs P1 timing |
| P1-2 | **Stream items through:** each item is analysed as soon as its group closes (the next marker is seen), while later photos are still uploading. Pricing and store category run **inside the same per-item request** (in parallel with Pass B), not after the whole batch. Cards fill in one by one, ready to review. | 5–8 s of waiting, and review starts ~1–2 min earlier per batch | 5–10 | — | M | Med (ordering) — item keys stay; the existing idempotent save/list | Test: a slow item doesn't block others; timing `ai_fill` p50/p90 |
| P1-3 | **Cut the per-item AI chain:** load rules, history, usage and connection **once per batch** (a single request with up to 6 items, or a short cache); skip the tag finder by sending all photos at low detail plus the last 3 (usually tags) at high, or run the finder on thumbnails during upload; send the photos as smaller full-detail crops (768 px) for the vision read | 3–6 s of waiting | 3–5 | AI cost ~2¢ → ~1¢ per item (≈$5–10/mo at 50 a week) | S–M | Low | Benchmark page: accuracy unchanged or better; `ai_fill` timing |
| P1-4 | **Model check on the Benchmark page:** gpt-4o-mini vs gpt-4.1-mini vs gpt-5-mini (low reasoning) on the 8 Listflow-made + 40 live items; switch only if accuracy ≥ today and p90 time is lower | 2–6 s if faster | 2–4 | Fewer wrong sizes/brands → fewer returns and "not as described" cases | S | Low (env switch, rollback = remove the env) | Benchmark table saved in NOTES |
| P1-5 | **Photo pipeline rewrite:** `createImageBitmap` (resize while decoding; no full-size base64), Blobs instead of base64 strings in state, **one** JPEG save after the fix, **1,600 px for eBay** (zoom) + 768 px for AI, upload the original only when Sel taps "Use original", stable file names for retries | 1–3 s of waiting per item, and no tab reloads on 300+ photo batches | 3–5 | **Bigger, sharper photos on eBay** (eBay's zoom guidance) → better conversion on graphic tees and tags | M | Med (iPhone Safari quirks) | Unit tests on sizing; a 300-photo batch on Sel's iPhone with Safari's memory monitor; average upload KB |
| P1-6 | **Price autopilot v1:** price = Sel's own sold history (median of similar sales, already in `own-sales-server.ts`) → else eBay sold data via the Marketplace Insights / Terapeak export when available → else asking-price comps × a discount. **Floor on by default** (e.g. 80% of price, rounded to .99, never under cost). Shows a confidence label ("from your 5 sales"). | 5–10 s, 1–2 taps | 5–8 | **Highest profit lever:** fewer overpriced items going stale, every item gets a floor → offers and markdowns can run safely. Expected +5–15% sell-through in 60 days on new listings (to measure) | M | Med (wrong price) — guardrail: never more than 25% under the comps median without a flag; floor ≥ cost | Tests; compare 60-day sell-through of new listings before vs after |
| P1-7 | **Auto-approve Ready items:** confident items (score ≥ 90, nothing blocking, price from history or ≥3 comps, duplicate check clean, Check with eBay passed) skip the card and go to a **"Will list in 10 min, Undo"** row. Flagged items open in a **one-card swipe review showing only the flagged fields** (the /batches review, moved into Batch upload). | **20–40 s on ~60% of items** | 15–25 | Neutral to positive (consistent titles and specifics). Guardrails below. | M | Med (a wrong listing goes live) — mitigated by the guardrails | Tests on the threshold; weekly audit of auto-approved items Sel edited later (target < 3%) |

**After Phase 1: ~25–35 s and ~5 taps per item → ~20–30 min a week of listing** (from ~45–75).

### Phase 2: phone can close, after-sale runs itself (≈1–2 weeks). Target: **~10–15 s, ~2–3 taps per item**

| # | Item | Saves | Min/wk | Profit impact | Effort | Risk | Verify |
|---|---|---|---|---|---|---|---|
| P2-1 | **Server queue is the default** for analysis (the `batch_jobs` code exists): photos upload → jobs start; push "23 items ready". Vercel: self-chaining runs under 60 s, or Pro / QStash if they hit limits. | All the "keep the page open" waiting | 10–15 | — | M | Med (jobs running twice) — claim-once locks exist | Close the app mid-batch → all drafts appear, 0 duplicates |
| P2-2 | **Server-side publishing** (queue-and-forget) with the idempotent `/api/ebay/list` | 3–5 s of waiting | 3–5 | Listings go live sooner (more days on sale) | M | Med | 50 published with the phone closed, 0 double listings |
| P2-3 | **Turn on the built automations with safe defaults**: auto offers to watchers (10%, never under floor/cost), price-drop ladder (30/45/60 d) **in preview-then-approve mode** for 2 weeks, smart relist at 90 d (≤10/day), promoted at 2–3% only on items over 60 days | — | **20–40** (offers, price cuts, relists by hand) | **Big:** watcher offers convert well; the 537 stale items start moving; relists bring back "new listing" visibility. Promoted fee only on sales it brings. | S (config + review) | Low–Med (all floor/cost-guarded, logged, and off by default) | Weekly summary: sell-through of items over 90 d, offer acceptance rate, ad cost vs ad-driven sales |
| P2-4 | **Haul cost in one tap:** at the start of a batch, "Bag cost $40 for this batch" → split across the items (by price weight). Back-fill for the 1,188 imported items: "average cost per item" setting. | — | 0 (new: ~1 min per batch) | Real profit per item → pricing coach, markdowns and offers can use "never below cost"; tax records (COGS) | S | Low | Profit tab shows a cost on 100% of new items |
| P2-5 | **Learn my fixes + history ON** (built), fed by the P0-2 correction log | 5–10 s on flagged items | 5–8 | More consistent titles/specifics → search ranking | S | Low | The correction rate per field drops week over week |
| P2-6 | **Sync backlog:** read pending edits in batches with GetItem 20 at a time (or GetMyeBaySelling detail), so the ~200-item backlog clears in one pass | — | 2–3 (fewer "why is this different" moments) | Listflow data is always current, so automations act on real prices | S | Low | `pendingEdits` = 0 within 24 h |
| P2-7 | **Buyer messages:** AI-drafted replies from the listing data (measurements, condition), one tap to send | — | 5–10 | Faster replies → more sales from questions | M | Low (never auto-sends) | Reply time; Sel's edits on the drafts |

**After Phase 2: ~10–15 s and ~2–3 taps per item → ~10–13 min a week of listing + ~15–25 min of after-sale ≈ 30–40 min a week** (from ~1.7–2.3 h).

### Phase 3: fastest capture and polish (≈2–3 weeks). Target: **~6–10 s for Ready items**

| # | Item | Saves | Min/wk | Profit impact | Effort | Risk | Verify |
|---|---|---|---|---|---|---|---|
| P3-1 | **In-app camera mode:** shoot → each photo uploads immediately → the SKU card closes the item and its analysis starts while Sel shoots the next one; a shot checklist (front/back/tag/flaw/tape) on the screen; works offline and catches up later | Most of the capture → draft time; the batch is done minutes after the last shot | 5–10 | Fewer missing tag shots → fewer wrong sizes and returns | L | Med (iOS camera quirks in a PWA) | Real session: drafts ready ≤2 min after the last shot |
| P3-2 | **Templates per item type** (tee, polo, jacket, jeans): default condition text, package, store category, floor %, specifics that are always the same | 3–5 s on flagged items | 3–5 | Consistent specifics → search | S | Low | Field-edit rate drops |
| P3-3 | **Keyboard/swipe-first review** on the Mac (J/K, Enter = approve, E = edit field) | 5–10 s per flagged item on desktop | 3–5 | — | S | Low | Timed review |
| P3-4 | **Split `batch-upload/page.tsx`** into capture / group / analyze / review modules (no visible change), done alongside P1/P2 rather than as a big-bang rewrite | — | — | — (fewer regressions) | L | Med | Existing tests + new module tests; the bundle size of that page |
| P3-5 | **Category-aspects cache warm-up:** pre-load eBay specifics for Sel's top 10 categories daily (the cache table exists) | 0.5–2 s on cold starts | 1 | — | S | Low | Cold-start `enrichMs` gone |

**After Phase 3: ~6–10 s per Ready item, ~20–30 s per flagged item (≈12 s average at 70% Ready) → ~10 min a week of listing.**

### Expected time per item after each phase (to be re-measured)

| | Today (est.) | After P1 | After P2 | After P3 |
|---|---|---|---|---|
| Sel's attention per item | 45–80 s | 20–30 s | 10–15 s | 6–10 s Ready / 20–30 s flagged (≈12 s avg) |
| Waiting per item | 8–15 s | 3–5 s | ~0 (phone can close) | ~0 |
| Taps per item | 10–16 | ~5 | 2–3 | 1–2 |
| Listing, 50 items/week | ~45–75 min | ~20–30 min | ~10–13 min | ~10 min |
| After-sale per week | 40–75 min | 40–75 min | 15–25 min | 15–25 min |
| **Total per week** | **~1.7–2.3 h** | **~1–1.7 h** | **~30–40 min** | **~25–35 min** |

### Profit levers ranked (what moves dollars)

1. **Floors on every item + auto offers to watchers** (P1-6, P2-3). Today 8% have floors.
2. **Moving stale stock** (45% over 90 d): price-drop ladder / markdown sale, smart relist, promoted only on stale (P2-3).
3. **Pricing from sold data** instead of asking prices (P1-6).
4. **Sharper 1,600 px photos** and no SKU card in the photos (P1-1, P1-5).
5. **Cost per haul** so every rule can say "never below cost" and ROI per rag-house trip is visible (P2-4).
6. **Accuracy** (model check, learn-my-fixes): fewer returns and "not as described" cases on sizes (P1-4, P2-5).

---

## 6. Guardrails: speed never costs accuracy

- **Auto-approve only when everything agrees:** confidence ≥ 90, brand and size read from a tag (or marked unbranded), price from ≥3 comps or Sel's own history, floor ≥ cost, Check with eBay (VerifyAdd) passed, duplicate catcher clean, no category warning. Anything else → the review card.
- **Undo window:** auto-approved items wait 10 minutes in "Listing soon, Undo" (or are listed as eBay scheduled listings, which can be cancelled) before going live.
- **Hard limits that can't be overridden:** never below floor or cost; price changes over 25% need a tap; never two listings for one draft (UUID/idempotency stays); title ≤ 80; size from eBay's list only.
- **Every automation:** off unless switched on, preview first, a daily cap, logged in `automation_log`, one switch to stop all.
- **Weekly audit** (in the weekly summary): auto-approved items Sel edited after listing, returns with a "size/not as described" reason, offers accepted below the suggested floor. If the edit rate goes over 3%, the auto-approve threshold goes up by itself.
- **Every change ships with tests + a timing metric**, and the before/after numbers go into NOTES.

---

## 7. Open questions for Sel

1. **Why the eBay app today?** Habit, speed, or something Listflow gets wrong? Phase 0 (P0-3) will show it, but his answer helps decide what goes first.
2. Is the SKU card always the **last** (or first) photo of an item? That makes the automatic split simpler and safer.
3. OK to set a default floor (e.g. 80% of price) and turn on offers to watchers in preview mode?
4. Average cost per item from the rag house (for the 1,188 imported items)?
5. Vercel Pro ($20/mo: 1-day logs, longer functions) — needed only if Phase 2 hits the 60 s limit.

## Sources (checked Dec 3, 2026)
- eBay visual identification / Magical Listing (Nov 11, 2026): https://www.digitalcommerce360.com/2026/11/11/ebay-visual-identification-magical-listing-tool/
- eBay bulk listing tool: https://innovation.ebayinc.com/stories/magical-bulk-listing-tool-is-ebays-latest-ai-powered-time-saver-for-sellers/ · https://www.ebay.co.uk/sellercentre/news/2025-january/ai-bulk-listings · https://www.3dsellers.com/blog/ebay-magical-listing-tool
- Clothing size complaints: https://community.ebay.com/forum/selling-57920/topic/anyone-else-having-problems-with-ebays-new-size-changes-making-it-impossible-to-relist-accurately-478592/ · https://pages.ebay.com/listing-sizes
- Vendoo: https://www.voolist.com/blog/vendoo-review · https://nifty.ai/post/vendoo-review
- List Perfectly bulk: https://listperfectly.com/selling/list-perfectly-batch-lister/
- Crosslist / Flyp / PrimeLister: https://crosslist.com/blog/best-crosslisting-apps-for-resellers · https://crosslist.com/blog/primelister-vs-list-perfectly · https://blog.vendoo.co/crosslist-vs-flyp
- Speed claims: https://sagnikbhattacharya.com/blog/resellers-use-ai-list-second-hand-items-faster · https://www.underpriced.app/blog/ai-tools-for-resellers-complete-guide-2026 · https://apps.apple.com/us/app/-/id6462701350
- Earlier study: ROADMAP.md §1.3–1.4 (Nov 26, 2026)
