// One server-side summary for the Dashboard (Nov 2026 audit, P2).
//
// The Dashboard used to fire 6 separate eBay-backed requests on every visit
// (stats, ship, 28-day sales, offers, messages, and the whole store just to
// count stale listings). This module computes all of it in one request with
// the cheapest eBay call for each number, and caches the result per seller
// for a couple of minutes so flipping back to the Dashboard is instant and
// costs no eBay calls.
import { after } from "next/server";
import { tradingRequest } from "@/lib/ebay-inventory";
import { extractItemBlocks, xmlFind, xmlFindAll } from "@/lib/ebay-listings";
import { fetchUnshippedOrders } from "@/lib/ebay-ship-orders";
import { countPendingOffers } from "@/lib/ebay-offers";
import { fetchUnansweredQuestions } from "@/lib/ebay-messages";
import { getEbayContext } from "@/lib/ebay-request-context";
import { cleanupReadyCount } from "@/lib/listing-cleanup-store";
import { reviewsToAnswer } from "@/lib/reviews-server";
import { getServiceClient } from "@/lib/supabase-service";
import { STALE_DAYS_THRESHOLD } from "@/lib/stale-listings";
import { parseTransactions } from "@/lib/sales-parse";
import { lastSevenDays, type HomeSale } from "@/lib/home-week";
export { lastSevenDays, type HomeSale };

export const SUMMARY_TTL_MS = 120_000;
export const TREND_DAYS = 28;
const DAY_MS = 86_400_000;

export interface DashboardSummary {
  active: number | null;
  weeklyRevenue: number | null;
  weeklySales: number | null;
  trendSales: HomeSale[] | null;
  shipCount: number | null;
  pendingOffers: number | null;
  buyerQuestions: number | null;
  /** Reviews that ask something, mention a problem, or are neutral/negative, with no reply yet. */
  reviewsToAnswer: number | null;
  /** Suggested listing fixes waiting for an OK (Clean up listings). */
  cleanupReady?: number | null;
  /** Live 30+ days (the whole "aging" pile -- context, not a to-do). */
  staleListings: number | null;
  /** Crossed 30 days in the last 7: the ones worth acting on this week. */
  newlyStale: number | null;
  generatedAt: string;
}

const ok = (body: string) => body.includes("<Ack>Success</Ack>") || body.includes("<Ack>Warning</Ack>");

// ---------------------------------------------------------------- sales --

/**
 * Paid sales in the window, parsed exactly like the Sales page
 * (src/lib/sales-parse.ts): de-duplicated, cancelled and unpaid orders
 * removed, item total = price x qty, dated by the sale (CreatedDate), not
 * eBay's ModTime.
 */
export function parseTrendSales(bodies: string | string[], sinceMs: number): HomeSale[] {
  const blocks = (Array.isArray(bodies) ? bodies : [bodies]).flatMap((b) => xmlFindAll(b, "Transaction"));
  return parseTransactions(blocks)
    .filter((s) => s.status === "paid" && Date.parse(s.soldAt) >= sinceMs)
    .map((s) => ({ soldAt: s.soldAt, total: s.itemTotal, qty: s.qty }));
}

function salesXml(from: string, to: string, page: number) {
  return `<?xml version="1.0" encoding="utf-8"?><GetSellerTransactionsRequest xmlns="urn:ebay:apis:eBLBaseComponents"><DetailLevel>ReturnAll</DetailLevel><IncludeContainingOrder>true</IncludeContainingOrder><ModTimeFrom>${from}</ModTimeFrom><ModTimeTo>${to}</ModTimeTo><Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination></GetSellerTransactionsRequest>`;
}

async function fetchSalesPages(nowMs: number): Promise<string[] | null> {
  const from = new Date(nowMs - TREND_DAYS * DAY_MS).toISOString();
  const to = new Date(nowMs).toISOString();
  const first = await tradingRequest("GetSellerTransactions", salesXml(from, to, 1), "1225");
  if (!ok(first.body)) return null;
  const pages = Math.min(parseInt(xmlFind(xmlFind(first.body, "PaginationResult"), "TotalNumberOfPages") || "1", 10) || 1, 10);
  const bodies = [first.body];
  for (let p = 2; p <= pages; p++) {
    const r = await tradingRequest("GetSellerTransactions", salesXml(from, to, p), "1225");
    if (ok(r.body)) bodies.push(r.body);
  }
  return bodies;
}

// ---------------------------------------------------------------- stale --
//
// Stale = active and started 30+ days ago. Instead of pulling every active
// listing (~1,300 → 7 big pages), ask eBay for the active list sorted
// oldest-first in small pages and binary-search for the first listing that
// is NOT stale. Its position is the stale count. ~6-7 tiny calls.

const STALE_PAGE_SIZE = 25;

export interface SortedPage {
  total: number;
  startTimes: Array<string | null>;
}

function activeSortedXml(page: number) {
  return `<?xml version="1.0" encoding="utf-8"?><GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ActiveList><Include>true</Include><Sort>StartTime</Sort><Pagination><EntriesPerPage>${STALE_PAGE_SIZE}</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination></ActiveList><DetailLevel>ReturnSummary</DetailLevel></GetMyeBaySellingRequest>`;
}

export function parseSortedPage(body: string): SortedPage | null {
  if (!ok(body)) return null;
  const list = xmlFind(body, "ActiveList") || body;
  const total = parseInt(xmlFind(xmlFind(list, "PaginationResult"), "TotalNumberOfEntries") || "0", 10) || 0;
  const startTimes = extractItemBlocks(list).map((it) => xmlFind(xmlFind(it, "ListingDetails"), "StartTime") || xmlFind(it, "StartTime") || null);
  return { total, startTimes };
}

/**
 * Counts stale listings given a fetcher for oldest-first pages (1-based).
 * Returns null if a page can't be read or eBay didn't actually sort.
 */
export async function countStaleSorted(
  fetchPage: (page: number) => Promise<SortedPage | null>,
  cutoffMs: number,
  pageSize = STALE_PAGE_SIZE,
): Promise<number | null> {
  const isOld = (s: string | null) => {
    const t = s ? Date.parse(s) : NaN;
    return Number.isFinite(t) && t <= cutoffMs;
  };
  const sorted = (p: SortedPage) =>
    p.startTimes.every((s, i) => i === 0 || !s || !p.startTimes[i - 1] || Date.parse(p.startTimes[i - 1]!) <= Date.parse(s));

  const first = await fetchPage(1);
  if (!first || !sorted(first)) return null;
  if (first.total === 0 || first.startTimes.length === 0) return 0;
  const pages = Math.ceil(first.total / pageSize);
  const cache = new Map<number, SortedPage>([[1, first]]);
  const get = async (p: number) => {
    if (!cache.has(p)) {
      const r = await fetchPage(p);
      if (!r || !sorted(r)) return null;
      cache.set(p, r);
    }
    return cache.get(p)!;
  };

  // Find the first page whose LAST item is not stale.
  let lo = 1;
  let hi = pages;
  let target = -1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const p = await get(mid);
    if (!p) return null;
    const last = p.startTimes[p.startTimes.length - 1] ?? null;
    if (p.startTimes.length && isOld(last)) {
      lo = mid + 1;
    } else {
      target = mid;
      hi = mid - 1;
    }
  }
  if (target === -1) return first.total; // every listing is stale
  const p = (await get(target))!;
  const within = p.startTimes.findIndex((s) => !isOld(s));
  return (target - 1) * pageSize + (within === -1 ? p.startTimes.length : within);
}

export const NEWLY_STALE_DAYS = 7;

/**
 * Stale (30+ days) and newly stale (crossed 30 days in the last 7 days) from
 * the same oldest-first pages: two binary searches, pages fetched once.
 * A big store imported from eBay is mostly "old" -- 1,018 of 1,248 -- so the
 * whole pile is shown as context and only the newly stale count as a to-do.
 */
export async function countStaleBoth(fetchPage: (page: number) => Promise<SortedPage | null>, nowMs: number): Promise<{ stale: number | null; newlyStale: number | null }> {
  const memo = new Map<number, Promise<SortedPage | null>>();
  const get = (p: number) => {
    if (!memo.has(p)) memo.set(p, fetchPage(p));
    return memo.get(p)!;
  };
  const stale = await countStaleSorted(get, nowMs - STALE_DAYS_THRESHOLD * DAY_MS);
  if (stale == null) return { stale: null, newlyStale: null };
  const older = await countStaleSorted(get, nowMs - (STALE_DAYS_THRESHOLD + NEWLY_STALE_DAYS) * DAY_MS);
  return { stale, newlyStale: older == null ? null : Math.max(0, stale - older) };
}

async function fetchStaleCounts(nowMs: number): Promise<{ stale: number | null; newlyStale: number | null }> {
  return countStaleBoth(async (page) => {
    const r = await tradingRequest("GetMyeBaySelling", activeSortedXml(page));
    return parseSortedPage(r.body);
  }, nowMs);
}

// --------------------------------------------------------------- active --

async function fetchActiveCount(): Promise<number | null> {
  const r = await tradingRequest(
    "GetMyeBaySelling",
    `<?xml version="1.0" encoding="utf-8"?><GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ActiveList><Include>true</Include><Pagination><EntriesPerPage>1</EntriesPerPage><PageNumber>1</PageNumber></Pagination></ActiveList></GetMyeBaySellingRequest>`,
  );
  if (!ok(r.body)) return null;
  const n = parseInt(xmlFind(r.body, "TotalNumberOfEntries") || "0", 10);
  return Number.isFinite(n) ? n : null;
}

// -------------------------------------------------------------- summary --

const settled = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);

export async function buildDashboardSummary(nowMs = Date.now()): Promise<DashboardSummary> {
  const [active, salesBodies, ship, offers, questions, stale, reviews, cleanup] = await Promise.allSettled([
    fetchActiveCount(),
    fetchSalesPages(nowMs),
    fetchUnshippedOrders(),
    countPendingOffers(),
    fetchUnansweredQuestions(),
    fetchStaleCounts(nowMs),
    (async () => reviewsToAnswer(getServiceClient(), getEbayContext(), nowMs))(),
    (async () => cleanupReadyCount(getServiceClient(), getEbayContext().userId))(),
  ]);
  const bodies = settled(salesBodies);
  const trend = bodies ? parseTrendSales(bodies, nowMs - TREND_DAYS * DAY_MS) : null;
  // Server-side fallback in UTC; the Dashboard recomputes "last 7 days" in
  // the seller's own time zone from trendSales (same as the Sales page).
  const weekly = trend ? lastSevenDays(trend, nowMs) : null;
  const shipRes = settled(ship);
  const q = settled(questions);
  return {
    active: settled(active),
    weeklyRevenue: weekly ? Math.round(weekly.revenue * 100) / 100 : null,
    weeklySales: weekly ? weekly.sales : null,
    trendSales: trend,
    shipCount: shipRes && !shipRes.error ? shipRes.items.filter((i) => !i.cancelRequested).length : null,
    pendingOffers: settled(offers),
    buyerQuestions: q && !q.error ? q.questions.length : null,
    reviewsToAnswer: settled(reviews)?.length ?? null,
    cleanupReady: settled(cleanup),
    staleListings: settled(stale)?.stale ?? null,
    newlyStale: settled(stale)?.newlyStale ?? null,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

// Per-seller cache (per server instance), stale-while-revalidate: fresh for
// SUMMARY_TTL_MS; after that, up to SUMMARY_STALE_MS old, the cached copy is
// returned straight away while ONE background rebuild runs (kept alive past
// the response with next/server `after`). So Home never waits on eBay on a
// repeat visit. In-flight builds are shared so a double-tap doesn't double
// the eBay calls. Failed numbers come back as null and are cached with the
// rest (the page keeps its previous value for any null).
export const SUMMARY_STALE_MS = 15 * 60_000;
const summaryCache = new Map<string, { value: DashboardSummary; at: number }>();
const inFlight = new Map<string, Promise<DashboardSummary>>();

function rebuild(userId: string, build: () => Promise<DashboardSummary>, now: () => number): Promise<DashboardSummary> {
  const pending = inFlight.get(userId);
  if (pending) return pending;
  const p = build()
    .then((value) => {
      for (const [k, v] of summaryCache) if (now() - v.at > SUMMARY_STALE_MS) summaryCache.delete(k);
      summaryCache.set(userId, { value, at: now() });
      return value;
    })
    .finally(() => inFlight.delete(userId));
  inFlight.set(userId, p);
  return p;
}

/** Cached per seller (see above); `fresh` skips the cache and waits for a rebuild. */
export function getDashboardSummary(
  userId: string,
  fresh = false,
  build: () => Promise<DashboardSummary> = () => buildDashboardSummary(),
  now: () => number = Date.now,
): Promise<DashboardSummary> {
  const hit = summaryCache.get(userId);
  const age = hit ? now() - hit.at : Infinity;
  if (!fresh && hit && age < SUMMARY_TTL_MS) return Promise.resolve(hit.value);
  if (!fresh && hit && age < SUMMARY_STALE_MS) {
    const bg = rebuild(userId, build, now);
    bg.catch(() => {});
    try {
      after(() => bg.catch(() => {}));
    } catch {
      // outside a request (tests): the promise just runs on
    }
    return Promise.resolve(hit.value);
  }
  return rebuild(userId, build, now);
}

/** Drop a seller's cached summary (e.g. after they act on an offer). */
export function invalidateDashboardSummary(userId: string) {
  summaryCache.delete(userId);
}
