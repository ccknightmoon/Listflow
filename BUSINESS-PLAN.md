# Listflow business plan (Dec 4, 2026)

Planning only: no code, no eBay, no database changes for this document. Branch `docs/business-plan` (on `main`). Numbers marked *est.* are estimates; competitor facts come from public pages and competitor blogs (marked), checked Dec 4, 2026. Builds on `LAUNCH-READINESS.md` (the launch checklist), `ROADMAP.md`, `SPEED-PLAN.md` and `MIGRATION-EBAY-2027.md`.

---

## 0. The short version

1. **The market is big and growing, and eBay itself is the main competitor.** US secondhand apparel is ~$56 B (2025) heading to ~$79 B by 2030; online resale ~$31 B in 2026 ([ThredUp 2026](https://newsroom.thredup.com/news/thredup-14th-resale-report), [Retail Dive](https://retaildive.com/news/us-resale-market-surpass-78-billion-in-2030-secondhand/816470/)). eBay's own free photo-to-listing AI is used by 10 M+ sellers and makes 800 k listings a day ([eBay, Nov 2026](https://www.ebayinc.com/stories/news/ebay-makes-selling-easier-with-a-new-camera-first-experience/)). Listflow can't win on "AI writes my listing" (that's free now). It wins on **volume + accuracy for clothing + money after the listing**.
2. **Positioning:** *"Shoot the rack, keep the profit."* The fastest way to get a pile of clothing listed on eBay (batch camera, SKU cards, tag-reading AI, prices from your own sales, auto-list with Undo) **and** the only tool that keeps working after it's listed (offer floors, offers to watchers, markdown ladder, relists, profit per item, taxes).
3. **First customer:** solo and part-time **clothing resellers on eBay** listing 30–300 items a week (rag houses, bins, thrift), phone-first. Sel is customer #1 and the proof.
4. **Pricing:** Free (25 items/mo) → **Starter $14.99** (150) → **Pro $29.99** (600, all automations) → **Business $59.99** (2,000, team seats). Annual = 2 months free. *Est.* variable cost 1.5–3¢ per item today, under 1¢ after a model switch → **~85–95% gross margin**; fixed costs ~$70–100/mo → **break-even at ~4 Pro subscribers**.
5. **Before opening to anyone else:** the LAUNCH-READINESS P0 list (Supabase Pro + backups, per-seller SKU index, Stripe, legal + eBay API License sublicense terms, rate limiting, **Vercel Pro — Hobby is non-commercial**), plus the **eBay write migration before June 30, 2027**.
6. **For Sel's own store (the playbook in §9):** $59 k of asking value sits in 1,189 live listings; **537 (45%) are 90+ days old, 1,097 (92%) have no offer floor, 0 have a cost.** The fastest money is floors → offers to watchers → a markdown ladder → relists, then costs on every new batch.

---

## 1. Market and competitors

### 1.1 Market
| Fact | Number | Source |
|---|---|---|
| US secondhand apparel, 2025 | ~$56 B, +13% | [ThredUp 2026 report](https://cf-assets-tup.thredup.com/resale_report/2026/ThredUp_Resale_Report_2026.pdf) |
| US secondhand apparel, 2030 | ~$78.8 B (≈7% a year) | [Retail Dive](https://retaildive.com/news/us-resale-market-surpass-78-billion-in-2030-secondhand/816470/) |
| US online resale, 2026 | ~$31 B (from $26 B in 2025) | ThredUp 2026 (via press summaries) |
| eBay AI listing use | 10 M+ sellers, 800 k AI-made listings/day | [eBay, Nov 2026](https://www.ebayinc.com/stories/news/ebay-makes-selling-easier-with-a-new-camera-first-experience/) |
| eBay clothing final value fee | 12.35% of the total sale + per-order fee (most CSA categories, since Feb 2025) | [eBay seller update](https://www.ebay.com/sellercenter/resources/seller-updates/2025-january/final-value-fee) |

### 1.2 Competitors (what they charge, where they're weak)
| Tool | Price (public / competitor blogs) | Strength | Weakness Listflow can use |
|---|---|---|---|
| **eBay Magical Listing / camera-first** | Free | In the eBay app, photo → draft in seconds, bulk tool for hundreds of photos | Single-item flow; clothing sizes/specifics often wrong or blank ([3Dsellers guide](https://www.3dsellers.com/blog/ebay-magical-listing-tool)); nothing after the listing (no floors strategy, markdown ladder, profit, COGS) |
| **Vendoo** | ~$9–90/mo by new items per month; AI and bulk on higher tiers ([vendoo.co/pricing](https://vendoo.co/pricing), [Nifty blog](https://www.nifty.ai/post/vendoo-pricing)) | Crosslisting to ~11 marketplaces | Desktop/extension-centric, AI is form-filling, caps by plan |
| **List Perfectly** | ~$29–249/mo, no free plan (Apr 2025 data, [Vendoo blog](https://blog.vendoo.co/list-perfectly-pricing-how-much-does-this-crosslisting-app-cost)) | Mature crosslister, bulk modes | Expensive for part-timers, features gated to top tier |
| **Crosslist** | ~$29.99–44.99/mo + $4.99 AI add-on ([Crosslist](https://crosslist.com/blog/best-crosslisting-apps-for-resellers), [Vendoo blog](https://blog.vendoo.co/how-much-is-crosslist)) | One form for all sites, AI from a photo | Generic AI, extension-based |
| **Flyp** | ~$9/mo after a 100-day trial ([Crosslist blog](https://crosslist.com/blog/flyp-cost)) | Cheapest; Poshmark sharing bot | Little AI ([Vendoo blog](https://blog.vendoo.co/crosslist-vs-flyp)) |
| **Nifty** | ~$25–90/mo, credits for AI ([Vendoo blog](https://blog.vendoo.co/nifty-ai-pricing), [Nifty docs](https://docs.nifty.ai/getting-started/choosing-a-plan)) | Automation + auto-delist across 6 sites ([docs](https://docs.nifty.ai/auto-delisting/auto-delisting)) | Credits model; automation built for Poshmark-style "sharing" |
| PrimeLister, OneShop, Closo, FlowLister, SellOut… | $10–50/mo | Niche (relist, Poshmark bots, crosslist) | No batch clothing AI + after-sale profit in one |

**The gap nobody owns:** *phone-first batch listing for eBay clothing that's accurate enough to skip review, plus the after-sale money work.* Crosslisters sell "everywhere"; eBay sells "fast single drafts". Listflow sells **"the whole pile, right, and sold at a profit."**

### 1.3 Moat (what's hard to copy)
- **Clothing accuracy loop:** tag-reading, eBay size mapping, "learn my fixes", own-history pricing — gets better per seller with use.
- **Batch workflow:** SKU-card split (first/last), camera mode with analysis while shooting, server hand-off when the phone locks, auto-list with Undo. Hard to bolt onto a form-filler.
- **After-sale autopilot with guardrails:** never under floor/cost, previews, one pause switch. Sellers trust it with their store.
- **Data:** per-seller sell-through and profit history (what sells, how fast, at what margin) → sourcing advice nobody else has.

---

## 2. Target customer

| Stage | Who | Size of the job | What they need most |
|---|---|---|---|
| **1 (now)** | Solo/part-time clothing resellers on eBay, phone-first, 30–300 items/week, rag houses/bins/thrift | 2–10 h/week listing, 1–3 h after-sale | Time per item, right sizes, stop stale stock, know profit |
| 2 | Full-time clothing sellers with 1–3 helpers, 300–1,500 items/week | Listing is a cost center | Team roles (lister/photographer/shipper), SKU/bin, throughput, SOPs |
| 3 | Multi-category flippers, consignment shops, bin stores | Mixed goods | Category breadth, crosslisting, inventory sync |

Stay with stage 1 until the numbers in §7 are healthy; stage 2 is a seat-based upsell of the same product.

**Jobs to be done:** "Turn this bag into listings before dinner." "Stop old stuff from rotting." "Tell me what I actually made." "Tell me what to buy next."

---

## 3. Core promise and onboarding (first listing in under 5 minutes)

**Promise:** *Snap photos → listed, priced, and selling.* Measured as: median time from "first photo" to "live on eBay" for new sellers, and seconds of the seller's attention per item.

| Minute | Step | Today | To build |
|---|---|---|---|
| 0:00 | Sign up (email or Apple/Google) | Sign-up is closed on purpose | Self-serve sign-up, email confirm, bot protection |
| 0:30 | **Connect eBay** (one OAuth tap) | ✅ | — |
| 1:00 | **Store health scan** while they wait: "You have $X listed; Y items are 90+ days old; Z have no offer floor. Fix in one tap." | Pieces exist (import, aging, bulk floor) | One screen that shows value before they list anything (activation) |
| 1:30 | Pick business policies + shipping preset (pre-filled from eBay) | ✅ (Settings) | Fold into onboarding |
| 2:00 | **Shoot 3 items** in camera mode (checklist: front/back/tag/flaws) | ✅ | Guided first batch with a demo SKU card |
| 3:30 | Review only flagged fields; price from comps; 80% floor | ✅ | — |
| 4:30 | **List** (eBay's own check first) → "Live on eBay ✓" | ✅ | Celebrate + share card ("I listed 3 items in 4 minutes") |

---

## 4. Pricing tiers and unit economics

### 4.1 Tiers (proposal; LAUNCH-READINESS had $29 Pro / $59 Power Seller)
| Plan | Price | New AI listings/mo | What's in it |
|---|---|---|---|
| **Free** | $0 | 25 | Batch + camera + AI listing, eBay import, store health scan. No automations. |
| **Starter** | $14.99 | 150 | + price from your sales, offer floors, offers to watchers, profit per item |
| **Pro** (anchor) | $29.99 | 600 | + auto-list with Undo, markdown ladder, smart relist, promoted rules, bulk floors/refresh, tax export, sourcing insights |
| **Business** | $59.99 | 2,000 | + 3 team seats (lister/shipper roles), SOP export, priority support |
| Add-on | $9.99 per +500 | — | Overage for busy months |

Annual billing = 2 months free. 14-day Pro trial on sign-up. Limits count **new AI listings**, never live inventory (sellers hate being punished for a big store).

### 4.2 Cost per item (*est.*)
| Cost | Today | After the model switch |
|---|---|---|
| AI vision read (gpt-4o-mini bills images ~33× text: ~6 full-detail photos ≈ 159 k input tokens) | ~2.4¢ | ~0.5–1¢ (patch-billed models, e.g. gpt-4.1-mini / gpt-5-mini; **benchmark first**) ([OpenAI pricing](https://developers.openai.com/api/docs/pricing), [community notes on image tokens](https://community.openai.com/t/gpt-4o-mini-consumes-more-than-20-times-tokens-for-images-than-gpt-4/876318)) |
| Specifics fill, store shelf, reply drafts (text) | ~0.2–0.4¢ | same |
| Photo storage + egress (8 × ~300 KB, cleaned after listing) | ~0.3–0.5¢ | same |
| eBay API | 0 (call limits, not money) | 0 |
| **Total per item** | **~3¢** | **~1–1.5¢** |

### 4.3 Per-plan margin (*est.*, at typical use ≈ 40% of the cap)
| Plan | Revenue | Stripe (2.9% + 30¢) | Items | AI+storage (today / after switch) | Gross margin |
|---|---|---|---|---|---|
| Free | $0 | — | ~15 | $0.45 / $0.20 | −$0.45 / −$0.20 (acquisition cost) |
| Starter | $14.99 | $0.73 | ~60 | $1.80 / $0.80 | 83% / 90% |
| Pro | $29.99 | $1.17 | ~250 | $7.50 / $3.25 | 71% / 85% |
| Pro at the cap | $29.99 | $1.17 | 600 | $18 / $7.80 | 36% / 70% — **switch models before launch** |
| Business | $59.99 | $2.04 | ~800 | $24 / $10.40 | 57% / 79% |

**Fixed costs (*est.*):** Vercel Pro $20 + Supabase Pro $25 + Upstash/QStash ~$0–10 + Sentry/Resend free tiers + domain/email ~$10 + insurance/legal amortized ~$30 → **~$85–100/mo**. **Break-even ≈ 4 Pro subscribers** after the model switch (≈ 5 today). 100 Pro-equivalent subscribers ≈ $3 k MRR, ≈ $2.4 k gross profit.

---

## 5. Growth plan

| Channel | What | Cost | Why it fits |
|---|---|---|---|
| **Reseller TikTok / YouTube / IG** | Sel films real sessions: "40 rag-house items listed in 12 minutes", "my 90-day-old stock: what I did", "what sold this week". Creators get affiliate codes. | Time; 20–30% recurring rev share for creators | Resellers learn from other resellers; time-lapse listing videos are proof |
| **Referrals** | Give a month, get a month (Pro); leaderboards per community | Cost of a month | Resellers are in tight groups (Discords, FB groups, "reseller Twitter") |
| **Free tier + store health scan** | Free scan of an eBay store: stale value, missing floors, size errors | ~$0.20/user | Value before any listing; turns into "fix in one tap" (paid) |
| **Community** | r/Flipping, r/eBay, reseller Discords/FB groups, Whatnot reseller streams; office hours | Time | Honest answers; no spam |
| **SEO / content** | "eBay listing app for clothing", "SKU card method", "eBay offer floor strategy", calculators (fee, profit, markdown) | Time | Evergreen; calculators get shared |
| **eBay developer ecosystem** | Pass the Application Growth Check; ask about eBay's partner/solution listings if offered | Free | Credibility + higher call limits ([eBay Growth Check](https://developer.ebay.com/api-docs/static/gs_request-an-application-growth.html)) |
| **Partnerships** | Rag houses / bins (flyers, QR codes), reseller suppliers (mailers, label printers), bookkeeping tools | Rev share | Meet sellers where they source |

Launch order: private beta (10–20 sellers from Sel's network, free Pro for feedback + testimonials) → creator affiliates → public free tier.

---

## 6. Retention features (why they stay)
1. **Weekly money email/push:** sold, profit, stale value, "3 actions worth $X" (one tap each).
2. **Stale-inventory autopilot:** floors, offers to watchers, markdown ladder, relist — previews first, never under floor/cost.
3. **Profit & taxes:** cost per haul in one tap, COGS per item, quarterly estimate, year-end export.
4. **Sourcing insights:** what sells fastest and at what margin, by brand/type/size, from their own data ("buy more Carhartt jackets, stop buying graphic tees under $15").
5. **Learning AI:** fewer fixes every week (learn-my-fixes), visible ("AI got 94% right this week").
6. **Team roles** (Business): photographer/lister/shipper with their own views.
7. Switching cost grows naturally with history (sales, costs, learned fixes, templates).

---

## 7. Metrics to track
| Metric | Definition | Target (first 6 months) |
|---|---|---|
| Activation | eBay connected **and** first item listed within 24 h of sign-up | ≥ 50% |
| Time to first listing | sign-up → first live item | median < 10 min |
| Items listed per active seller per week | live listings created via Listflow | ≥ 40 |
| Seller time per item | `timing.session` your-time ÷ items | ≤ 20 s (Ready ≤ 10 s) |
| Edit rate after auto-list | auto-listed items edited later | < 3% |
| Sell-through | sold ÷ (sold + live) over 90 days, counting ended items | +10 pts vs. the seller's baseline |
| Days to sell (median) | listed → sold | trending down |
| Profit per item | sale − fees − shipping − cost | visible on 100% of new items |
| Offers | offers sent to watchers, acceptance rate, $ recovered | tracked weekly |
| Paid conversion | free → paid within 30 days | ≥ 8% |
| Logo churn / net revenue retention | monthly | < 5% / > 100% |
| AI cost per item, eBay calls per item | from `ai_usage` and app health | ≤ 1.5¢; well under limits |
| Support load | tickets per 100 sellers per week | < 5 |

---

## 8. Risks
| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| **eBay Trading API shutdown, June 30, 2027 (no extensions)** | Certain / fatal if missed | `MIGRATION-EBAY-2027.md`: reads already shadow-compared; move writes to the GraphQL Listing API after one test listing confirms eBay-app editing; target done by **Mar 31, 2027** |
| **eBay API License / policy** (user sublicense with eBay as third-party beneficiary, AI-content and restricted-API terms, app checks) | Medium / high | Add the required sublicense terms to Terms of Service; pass Growth Check; read the current license with a lawyer ([eBay API License](https://developer.ebay.com/develop/get-started/api-license-agreement)) |
| **Call limits** (Trading default 5,000/day per app) | High once >30 active sellers / medium | Growth Check early; batch reads (GetItem 3-at-a-time, sync by events), cache, per-seller budgets ([eBay call limits](https://developer.ebay.com/support/api-call-limits)) |
| **eBay's free AI gets good enough** | High / high | Compete on batch volume, clothing accuracy, after-sale profit and data, not on "AI writes a title" |
| **AI cost or model changes** | Medium / medium | Benchmark page, model switch by env var, per-plan caps, daily safety cap (exists) |
| **Wrong auto-actions** (bad price, wrong size, double listing) | Low / high (trust) | Guardrails exist: floor/cost checks, eBay VerifyAdd, Undo window, UUID dedupe, pause-all switch, weekly audit |
| **Single developer / bus factor** | High / high | Tests (1,500+), docs, staging env, runbooks, managed services |
| **Vercel Hobby is non-commercial** | Certain once charging | Move to Pro before the first paid user |
| **Data/privacy** (buyer addresses on Ship, eBay tokens) | Low / high | Encrypted tokens (done), RLS (done), account deletion (done), PII scrubbing in Sentry, retention policy |
| **Crosslisting to sites without official APIs** (Poshmark etc.) | Medium / medium | Only via official APIs; don't build bots that break other sites' terms |
| **Brand name** "Listflow" may collide with other products | Unknown | Trademark search before spending on brand |

---

## 9. Seller playbook for Sel's own store (using Listflow)

**Where the store is (live data, Dec 4):** 1,189 live listings, **~$59 k** asking value, median ~$32, **537 (45%) older than 90 days**, **1,097 (92%) without a Best Offer floor**, **0 items with a cost**, 182 eBay-app edits waiting to sync. (Sold history in Listflow only starts this week, so sell-through must be measured from here on.)

### 9.1 This week (once the speed stack is pushed)
1. **Floors on everything:** Settings → Listing speed → floor 80% → *Live listings without a floor* → Preview → set `BULK_FLOOR_ENABLED=1` in Vercel → *Add floors* (now reads the live price first). Every new item already gets 80%.
2. **Average cost for imported items:** Settings → default cost per item type (e.g. tees $2, polos $3, jackets $6 — use rag-house per-lb math). From now on, type the haul cost once per batch ("Split by price").
3. **Turn on offers to watchers in preview mode:** 10% off for items 14+ days old with 1+ watcher, never under floor/cost; approve the first two weeks by hand.

### 9.2 Pricing and the markdown ladder
| Age | Action | Guardrail |
|---|---|---|
| 0–30 days | Full price (own sold history first, then comps); floor 80% | Accept offers ≥ floor automatically |
| 30 days, watchers > 0 | Offer to watchers 10% | ≥ floor and ≥ cost |
| 45–60 days | Price −10% (ladder) | ≥ floor |
| 60–90 days | Promoted Listings standard at 2–4% **only on these** | Ad fee is paid only on attributed sales; check sales-with-ads vs. fee monthly |
| 90 days | **Smart relist** (end + sell as new) or a store markdown sale −15–20% | ≤ 10/day; keep the SKU |
| 120–150 days | Bundle offers / lots by brand or size; last offer at floor | — |
| 180+ days | Liquidate (lot on eBay, consign, or donate for the write-off) | Free the shelf space and the cash |

Rule of thumb from reseller practice: review anything older than 90 days monthly and exit when market sell-through drops ([Closo, vendor blog](https://closo.co/blogs/inventory-logistics-management/sell-through)). A 60–90-day trigger is the common default ([same source](https://closo.co/blogs/inventory-logistics-management/how-to-manage-excess-inventory)); tune it with Listflow's own sold data after 60 days.

### 9.3 Listing cadence
- **List every day** (even 15–30 items) rather than one big weekly drop: steady new listings, steady sales, smaller review sessions. Camera mode + server hand-off make short daily sessions cheap.
- **Seasonal timing:** Dec–Feb outerwear/hoodies/holiday tees; Mar–May shorts, polos, light jackets; Aug–Oct back-to-school, football, flannels. List 4–6 weeks before the season.

### 9.4 Sourcing by what sells
- Track **days-to-sell and profit by brand × type × size** (Listflow has the data once costs are in). Buy more of anything that sells in < 30 days at > $15 profit; stop buying categories that sit > 90 days.
- Per bag: target **≥ 5× cost** in asking value and ≥ 3× in realized sales (after fees ~12.35% + shipping).
- Keep a "never again" list (brands/types that rot) and a "buy on sight" list.

### 9.5 Promoted listings ROI (simple test)
- Run Promoted Listings standard at 3% on items 60+ days old for 30 days; compare their sell-through and price with a similar unpromoted group. Keep it only where (extra sales × profit) > ad fees.

### 9.6 Weekly 20-minute routine
Mon: weekly money email → approve offers/markdowns (5 min). Daily: one batch (camera, cards last), List all Ready. Fri: ship queue + costs check (5 min). Monthly: stale review + sourcing list (10 min).

---

## 10. Next builds, prioritized (don't build yet)

Impact ★–★★★★★ · Effort S < ½ day, M 1–2 days, L 3+ days. "For sellers" = money/time for resellers; "For Listflow" = revenue/retention for the business.

| # | Feature | For sellers | For Listflow | Effort | Why now |
|---|---|---|---|---|---|
| 1 | **Vision model switch via Benchmark** (gpt-4.1-mini / gpt-5-mini on Sel's items; switch only if accuracy ≥ today) | ★★ (faster) | ★★★★★ (AI cost −50–80%) | S | Pricing only works at ~1¢/item |
| 2 | **Stale-inventory autopilot screen** ("Money sitting still": $ value by age, one-tap floors/offers/ladder/relist with previews) | ★★★★★ | ★★★★ | M | 45% of Sel's store is 90+ days old |
| 3 | **eBay writes on the GraphQL Listing API** (after one test listing) | ★★★ (keeps working) | ★★★★★ (existential) | L | June 30, 2027 deadline |
| 4 | **Self-serve sign-up + Stripe plans + plan limits** | — | ★★★★★ | M–L | No revenue without it |
| 5 | **Onboarding store health scan** (value in minute 1) | ★★★ | ★★★★★ (activation) | M | Best first impression; uses existing import/aging/floors |
| 6 | **Profit-first home** (profit per item/batch/haul, COGS, quarterly tax estimate) | ★★★★ | ★★★★ (retention) | M | Costs now come from haul split + defaults |
| 7 | **Sourcing insights** (what sells, how fast, margin by brand/type/size) | ★★★★ | ★★★★ (unique data) | M | Needs ~60 days of sold_at + costs |
| 8 | **Weekly money digest** (email/push, 3 one-tap actions) | ★★★ | ★★★★ (retention) | S–M | Pieces exist (weekly summary, push) |
| 9 | **Referral + creator affiliate codes** | — | ★★★★ (growth) | S | Cheapest acquisition for this audience |
| 10 | **Team seats & roles** (lister/shipper) | ★★★ | ★★★ (Business tier) | M | Stage-2 sellers |
| 11 | **Desktop keyboard review** (J/K/Enter) | ★★ | ★★ | S | Planned P3-3 |
| 12 | **Crosslisting (official APIs only) with auto-delist** | ★★★ | ★★★ (bigger market) | L | After the eBay migration; avoid bot-based integrations |

**Top 5 business moves:** (1) switch the vision model after a benchmark, then lock pricing at Free/$14.99/$29.99/$59.99; (2) finish the LAUNCH-READINESS P0s incl. Vercel Pro + eBay license terms, then a 10–20-seller private beta; (3) ship the store health scan as the onboarding hook; (4) Sel's own "before/after" content + creator affiliates; (5) finish the eBay Listing API write migration by Mar 31, 2027.

---

## Sources
- ThredUp 14th Resale Report (2026): [newsroom](https://newsroom.thredup.com/news/thredup-14th-resale-report) · [PDF](https://cf-assets-tup.thredup.com/resale_report/2026/ThredUp_Resale_Report_2026.pdf) · [Retail Dive](https://retaildive.com/news/us-resale-market-surpass-78-billion-in-2030-secondhand/816470/)
- eBay camera-first AI listing (Nov 2026): [eBay Inc.](https://www.ebayinc.com/stories/news/ebay-makes-selling-easier-with-a-new-camera-first-experience/) · [Digital Commerce 360](https://www.digitalcommerce360.com/2026/11/11/ebay-visual-identification-magical-listing-tool/) · [3Dsellers guide](https://www.3dsellers.com/blog/ebay-magical-listing-tool)
- eBay fees: [final value fee update](https://www.ebay.com/sellercenter/resources/seller-updates/2025-january/final-value-fee) · [selling fees help](https://www.ebay.com/help/selling/fees-credits-invoices/selling-fees?id=4822)
- eBay developer terms: [API License Agreement](https://developer.ebay.com/develop/get-started/api-license-agreement) · [API call limits](https://developer.ebay.com/support/api-call-limits) · [Application Growth Check](https://developer.ebay.com/api-docs/static/gs_request-an-application-growth.html)
- Competitors (vendor/competitor sources, treat as marketing): [Vendoo pricing](https://vendoo.co/pricing) · [Nifty on Vendoo pricing](https://www.nifty.ai/post/vendoo-pricing) · [Vendoo on List Perfectly](https://blog.vendoo.co/list-perfectly-pricing-how-much-does-this-crosslisting-app-cost) · [Vendoo on Crosslist](https://blog.vendoo.co/how-much-is-crosslist) · [Crosslist on Flyp](https://crosslist.com/blog/flyp-cost) · [Crosslist best apps](https://crosslist.com/blog/best-crosslisting-apps-for-resellers) · [Vendoo on Nifty](https://blog.vendoo.co/nifty-ai-pricing) · [Nifty plans](https://docs.nifty.ai/getting-started/choosing-a-plan) · [Nifty auto-delisting](https://docs.nifty.ai/auto-delisting/auto-delisting)
- AI pricing: [OpenAI pricing](https://developers.openai.com/api/docs/pricing) · [gpt-4o-mini image tokens (community)](https://community.openai.com/t/gpt-4o-mini-consumes-more-than-20-times-tokens-for-images-than-gpt-4/876318) · [strathweb on 4o-mini image cost](https://strathweb.com/2024/10/how-gpt-4o-mini-can-be-simultaneously-20x-cheaper-and-2x-more-expensive-than-gpt-4o/)
- Inventory practice (vendor blogs): [Closo sell-through](https://closo.co/blogs/inventory-logistics-management/sell-through) · [Closo excess inventory](https://closo.co/blogs/inventory-logistics-management/how-to-manage-excess-inventory)
- Listflow's own data (read-only SQL, Dec 4, 2026) and `SPEED-PLAN.md` §1.
