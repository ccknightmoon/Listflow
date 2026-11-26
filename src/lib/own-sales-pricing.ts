// "You sold 3 like this for $28–$35 in ~12 days" (Phase 2). Pure.
// Real SOLD prices from the seller's own sales (eBay's sold-price API is
// restricted), matched by brand, type and title words.

export interface OwnSale {
  listingId: string;
  title: string;
  price: number; // item total per unit
  soldAt: string;
  listedAt: string | null;
  brand: string | null;
  itemType: string | null;
  size: string | null;
}

export interface OwnQuery { title: string; brand: string; itemType: string; size: string }

export interface OwnMatch extends OwnSale { score: number; daysToSell: number | null }

export interface OwnSummary {
  count: number;
  low: number;
  high: number;
  median: number;
  avgDaysToSell: number | null;
  matches: OwnMatch[];
}

const STOP = new Set(["the", "and", "for", "with", "mens", "men", "womens", "women", "size", "vintage", "new", "used", "of", "a", "in", "s", "m", "l", "xl", "xxl"]);
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
export function words(s: string): Set<string> {
  return new Set(norm(s).split(" ").filter((w) => w.length > 1 && !STOP.has(w)));
}

export function similarity(q: OwnQuery, s: OwnSale): number {
  let score = 0;
  const qb = norm(q.brand), sb = norm(s.brand);
  if (qb && sb) {
    if (qb === sb) score += 4;
    else return 0; // a different brand isn't a comparable
  } else if (qb && norm(s.title).includes(qb)) score += 3;
  const qt = norm(q.itemType), st = norm(s.itemType);
  if (qt && st && qt === st) score += 2;
  const qw = words(q.title), sw = words(s.title);
  let overlap = 0;
  for (const w of qw) if (sw.has(w)) overlap++;
  score += Math.min(3, overlap * 0.5);
  if (q.size && s.size && norm(q.size) === norm(s.size)) score += 0.5;
  return score;
}

export const MIN_SCORE = 4;

export function ownSalesSummary(q: OwnQuery, sales: OwnSale[], max = 5): OwnSummary | null {
  const scored: OwnMatch[] = sales
    .filter((s) => Number.isFinite(s.price) && s.price > 0)
    .map((s) => {
      const sold = Date.parse(s.soldAt), listed = s.listedAt ? Date.parse(s.listedAt) : NaN;
      return { ...s, score: similarity(q, s), daysToSell: Number.isFinite(sold) && Number.isFinite(listed) && sold >= listed ? Math.round((sold - listed) / 86_400_000) : null };
    })
    .filter((m) => m.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || Date.parse(b.soldAt) - Date.parse(a.soldAt));
  if (!scored.length) return null;
  const prices = scored.map((m) => m.price).sort((a, b) => a - b);
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  const days = scored.map((m) => m.daysToSell).filter((d): d is number => d != null);
  return {
    count: scored.length,
    low: prices[0],
    high: prices[prices.length - 1],
    median: Math.round(median * 100) / 100,
    avgDaysToSell: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
    matches: scored.slice(0, max),
  };
}
