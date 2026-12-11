// "Is Promoted Listings paying?" (round-3 upgrade 6). Pure; read-only.
// eBay's general (cost-per-sale) ads only charge when a buyer clicked the ad
// and bought within 30 days, so every ad fee in eBay Finances belongs to a
// sale the ad helped. Per sale: what the buyer paid for the item, eBay's
// selling fees, the ad fee, and how much of the sale the ad took.
import { isAdFee, type LedgerTx } from "@/lib/ledger";
import { normalizeOrderId } from "@/lib/finance-match";

export interface RoiSale { orderId: string | null; listingId: string; title: string; itemTotal: number; soldAt: string }

export interface AdSale {
  listingId: string | null;
  title: string;
  soldAt: string | null;
  saleTotal: number | null;
  adFee: number;
  /** ad fee / item price, percent (null when the sale isn't found) */
  adShare: number | null;
  costly: boolean;
}

export interface RoiSummary {
  days: number;
  salesCount: number;
  salesTotal: number;
  adSalesCount: number;
  adSalesTotal: number;
  adSpend: number;
  /** ad spend / sales the ads helped, percent */
  adShare: number | null;
  /** share of all sales that came through an ad, percent */
  adSalesPct: number | null;
  verdict: "none" | "ok" | "high";
  message: string;
  sales: AdSale[];
}

/** An ad that took this much of the item price or more is flagged. */
export const COSTLY_SHARE = 15;
/** Overall share above this = "high". */
export const HIGH_SHARE = 10;

const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

export function promotedRoi(ledger: LedgerTx[], sales: RoiSale[], startMs: number, endMs: number): RoiSummary {
  const days = Math.max(1, Math.round((endMs - startMs) / 86_400_000));
  const inRange = (d: string) => { const t = Date.parse(d); return Number.isFinite(t) && t >= startMs && t < endMs; };
  const recent = sales.filter((s) => inRange(s.soldAt));
  const byOrder = new Map<string, RoiSale[]>();
  const byItem = new Map<string, RoiSale[]>();
  for (const s of sales) {
    const o = normalizeOrderId(s.orderId);
    if (o) byOrder.set(o, [...(byOrder.get(o) ?? []), s]);
    if (s.listingId) byItem.set(s.listingId, [...(byItem.get(s.listingId) ?? []), s]);
  }
  // Ad fees (and their refunds) per order, or per item when eBay gave no order.
  const fees = new Map<string, { cents: number; sale: RoiSale | null; key: string }>();
  for (const t of ledger) {
    if (!isAdFee(t) || !inRange(t.date)) continue;
    const order = normalizeOrderId(t.orderId ?? t.refOrderId ?? null);
    const lines = order ? byOrder.get(order) : undefined;
    const sale = (lines && (lines.find((l) => l.listingId === t.itemId) ?? lines[0])) ?? (t.itemId ? byItem.get(t.itemId)?.[0] ?? null : null);
    const key = sale ? `${normalizeOrderId(sale.orderId) ?? ""}|${sale.listingId}` : order ? `o:${order}` : t.itemId ? `i:${t.itemId}` : `t:${t.id}`;
    const cur = fees.get(key) ?? { cents: 0, sale, key };
    cur.cents += -t.amountCents; // a debit is negative; a refunded ad fee is a credit
    fees.set(key, cur);
  }
  const adSales: AdSale[] = [...fees.values()].filter((f) => f.cents > 0).map((f) => {
    const adFee = f.cents / 100;
    const saleTotal = f.sale ? r2(f.sale.itemTotal) : null;
    const adShare = saleTotal ? pct(adFee, saleTotal) : null;
    return { listingId: f.sale?.listingId ?? null, title: f.sale?.title ?? "A sale from before this window", soldAt: f.sale?.soldAt ?? null, saleTotal, adFee: r2(adFee), adShare, costly: adShare !== null && adShare >= COSTLY_SHARE };
  }).sort((a, b) => (b.adShare ?? -1) - (a.adShare ?? -1) || b.adFee - a.adFee);

  const adSpend = r2(adSales.reduce((a, s) => a + s.adFee, 0));
  const matched = adSales.filter((s) => s.saleTotal !== null);
  const adSalesTotal = r2(matched.reduce((a, s) => a + (s.saleTotal ?? 0), 0));
  const salesTotal = r2(recent.reduce((a, s) => a + s.itemTotal, 0));
  const share = pct(matched.reduce((a, s) => a + s.adFee, 0), adSalesTotal);
  const verdict: RoiSummary["verdict"] = adSpend === 0 ? "none" : share !== null && share > HIGH_SHARE ? "high" : "ok";
  const money = (x: number) => `$${x.toFixed(2)}`;
  const message = verdict === "none"
    ? `No ad fees in the last ${days} days.`
    : verdict === "high"
      ? `Ads cost ${money(adSpend)} and took ${share}% of the ${matched.length} sales they helped (${money(adSalesTotal)}). That's high for low-priced items: try a lower ad rate, or no ads on items under about $25.`
      : `Ads cost ${money(adSpend)}, ${share ?? 0}% of the ${matched.length} sales they helped (${money(adSalesTotal)}). That's a fair price for a sale, if those buyers wouldn't have found the item anyway.`;
  return {
    days, salesCount: recent.length, salesTotal, adSalesCount: adSales.length, adSalesTotal, adSpend, adShare: share,
    adSalesPct: recent.length ? pct(matched.filter((s) => s.soldAt && inRange(s.soldAt)).length, recent.length) : null,
    verdict, message, sales: adSales,
  };
}
