// Store funnel by category (round-3 upgrade 8). Pure; read-only.
// Per category over the last 30 days: live items, times seen in search
// (impressions), listing views, sales, asking vs sold price, and a plain
// verdict that says WHERE buyers drop off -- not seen (title/brand/size),
// seen but not clicked (first photo/price in search), clicked but not
// bought (price/details), or selling.
import type { ListingTraffic } from "@/lib/ebay-traffic";

export interface FunnelLive { listingId: string; category: string | null; price: number }
export interface FunnelSale { category: string | null; price: number; soldAt: string }

export type FunnelVerdict = "not_seen" | "not_clicked" | "not_bought" | "selling" | "too_few";

export interface FunnelRow {
  category: string;
  live: number;
  impressions: number;
  views: number;
  /** views / impressions, percent (null with no impressions) */
  ctr: number | null;
  sales: number;
  /** sales / (live + sales), percent */
  sellThrough: number;
  avgAsking: number | null;
  avgSold: number | null;
  verdict: FunnelVerdict;
  tip: string;
}

export const FUNNEL_DAYS = 30;
/** Under this many search impressions per live item in 30 days = hardly seen. */
export const LOW_SEEN_PER_ITEM = 30;
/** Under this click rate (views per impression, %) = seen but not clicked. */
export const LOW_CTR = 0.6;
/** At least this many views with no sale = clicked but not bought. */
export const VIEWS_NO_SALE = 20;
export const MAX_ROWS = 12;

export const OTHER = "Other";

export function categoryKey(c: string | null | undefined): string {
  const s = (c ?? "").trim();
  return s || OTHER;
}

const TIPS: Record<FunnelVerdict, string> = {
  not_seen: "Hardly seen in search. Better titles and filled-in brand and size help more than a lower price.",
  not_clicked: "Seen but rarely clicked. Try a stronger first photo, or check the price buyers see in search.",
  not_bought: "Buyers look but don't buy. Compare the price with what you sold, and add measurements.",
  selling: "Selling. Keep sourcing this.",
  too_few: "Too few items or views to judge yet.",
};

export function verdictFor(r: Pick<FunnelRow, "live" | "impressions" | "views" | "ctr" | "sales">): FunnelVerdict {
  if (r.sales > 0) return "selling";
  if (r.live < 3) return "too_few";
  if (r.impressions / r.live < LOW_SEEN_PER_ITEM) return "not_seen";
  if (r.ctr !== null && r.ctr < LOW_CTR) return "not_clicked";
  if (r.views >= VIEWS_NO_SALE) return "not_bought";
  return "too_few";
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

export function buildFunnel(live: FunnelLive[], traffic: ListingTraffic[], sales: FunnelSale[], now = Date.now(), days = FUNNEL_DAYS): FunnelRow[] {
  const byId = new Map(traffic.map((t) => [t.listingId, t]));
  const since = now - days * 86_400_000;
  type Acc = { live: number; impressions: number; views: number; sales: number; asking: number[]; sold: number[] };
  const acc = new Map<string, Acc>();
  const get = (k: string) => {
    let a = acc.get(k);
    if (!a) acc.set(k, (a = { live: 0, impressions: 0, views: 0, sales: 0, asking: [], sold: [] }));
    return a;
  };
  for (const l of live) {
    const a = get(categoryKey(l.category));
    a.live++;
    if (l.price > 0) a.asking.push(l.price);
    const t = byId.get(l.listingId);
    a.impressions += t?.impressions ?? 0;
    a.views += t?.views ?? 0;
  }
  for (const s of sales) {
    const t = Date.parse(s.soldAt);
    if (!Number.isFinite(t) || t < since || t > now) continue;
    const a = get(categoryKey(s.category));
    a.sales++;
    if (s.price > 0) a.sold.push(s.price);
  }
  let rows: FunnelRow[] = [...acc.entries()].map(([category, a]) => {
    const ctr = a.impressions > 0 ? Math.round((a.views / a.impressions) * 1000) / 10 : null;
    const base = { live: a.live, impressions: a.impressions, views: a.views, ctr, sales: a.sales };
    const verdict = verdictFor(base);
    return {
      category, ...base,
      sellThrough: a.live + a.sales > 0 ? Math.round((a.sales / (a.live + a.sales)) * 1000) / 10 : 0,
      avgAsking: avg(a.asking), avgSold: avg(a.sold), verdict, tip: TIPS[verdict],
    };
  });
  rows.sort((x, y) => y.live + y.sales - (x.live + x.sales) || x.category.localeCompare(y.category));
  if (rows.length > MAX_ROWS) {
    // Fold the smallest categories into "Other" so the list stays short.
    const keep = rows.slice(0, MAX_ROWS - 1).filter((r) => r.category !== OTHER);
    const fold = rows.filter((r) => !keep.includes(r));
    const folded = fold.reduce((o, r) => ({ live: o.live + r.live, impressions: o.impressions + r.impressions, views: o.views + r.views, sales: o.sales + r.sales }), { live: 0, impressions: 0, views: 0, sales: 0 });
    const ctr = folded.impressions > 0 ? Math.round((folded.views / folded.impressions) * 1000) / 10 : null;
    const verdict = verdictFor({ ...folded, ctr });
    const wAvg = (pick: (r: FunnelRow) => number | null, w: (r: FunnelRow) => number) => {
      let n = 0, sum = 0;
      for (const r of fold) { const v = pick(r); if (v !== null) { sum += v * w(r); n += w(r); } }
      return n ? Math.round((sum / n) * 100) / 100 : null;
    };
    rows = [...keep, {
      category: OTHER, ...folded, ctr,
      sellThrough: folded.live + folded.sales > 0 ? Math.round((folded.sales / (folded.live + folded.sales)) * 1000) / 10 : 0,
      avgAsking: wAvg((r) => r.avgAsking, (r) => r.live), avgSold: wAvg((r) => r.avgSold, (r) => r.sales), verdict, tip: TIPS[verdict],
    }];
  }
  return rows;
}
