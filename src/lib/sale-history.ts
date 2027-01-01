// The seller's own sales as rows of own_sale_history (Jan 1, 2027). Pure.
//
// Read from the Fulfillment API's getOrders, which goes back two years (the
// Sales page's GetSellerTransactions stops at 90 days) and already says what
// was cancelled, refunded or discounted. Only the item, the money and the
// date are kept: no buyer name, username or address (eBay API License).
import { normalizeOrderId } from "@/lib/finance-match";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const amount = (v: unknown) => {
  const x = Number(obj(v).value);
  return Number.isFinite(x) ? x : 0;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/** One sold listing in one order. */
export interface SoldLine {
  key: string;
  listingId: string;
  orderId: string;
  title: string;
  /** Per item, after the seller's discounts; no shipping or tax. */
  price: number;
  qty: number;
  soldAt: string;
  /** Cancelled, or at least half of the item money went back. */
  refunded: boolean;
  soldFormat: string | null;
}

export const saleKey = (orderId: string, listingId: string) => `${normalizeOrderId(orderId)}|${listingId}`;

const PAID = new Set(["PAID", "PARTIALLY_REFUNDED", "FULLY_REFUNDED"]);

/** Sold lines of one Fulfillment order; [] when it was never paid. */
export function soldLinesFromOrder(order: unknown): SoldLine[] {
  const o = obj(order);
  const orderId = str(o.orderId);
  const soldAt = str(o.creationDate);
  const payment = str(o.orderPaymentStatus);
  if (!orderId || !Number.isFinite(Date.parse(soldAt)) || !PAID.has(payment)) return [];
  const cancelled = str(obj(o.cancelStatus).cancelState) === "CANCELED";

  // The same listing twice in one order (two sizes of one listing) = one row.
  const byListing = new Map<string, { title: string; total: number; qty: number; refunds: number; format: string | null }>();
  for (const li of arr(o.lineItems)) {
    const listingId = str(li.legacyItemId);
    const total = li.discountedLineItemCost ? amount(li.discountedLineItemCost) : amount(li.lineItemCost);
    if (!/^\d{6,20}$/.test(listingId) || !(total > 0)) continue;
    const qty = Math.max(1, Math.round(Number(li.quantity)) || 1);
    const refunds = arr(li.refunds).reduce((t, r) => t + amount(r.amount), 0);
    const prev = byListing.get(listingId);
    if (prev) { prev.total += total; prev.qty += qty; prev.refunds += refunds; }
    else byListing.set(listingId, { title: str(li.title), total, qty, refunds, format: str(li.soldFormat) || null });
  }
  const itemsTotal = [...byListing.values()].reduce((t, l) => t + l.total, 0);
  const lineRefunds = [...byListing.values()].reduce((t, l) => t + l.refunds, 0);
  const orderRefunds = arr(obj(o.paymentSummary).refunds).reduce((t, r) => t + amount(r.amount), 0);
  // Refund not tied to a line: judged against the whole order.
  const wholeOrder = cancelled || payment === "FULLY_REFUNDED" || (lineRefunds === 0 && orderRefunds >= itemsTotal * 0.5);

  return [...byListing].map(([listingId, l]) => ({
    key: saleKey(orderId, listingId), listingId, orderId: normalizeOrderId(orderId) as string, title: l.title,
    price: r2(l.total / l.qty), qty: l.qty, soldAt,
    refunded: wholeOrder || l.refunds >= l.total * 0.5,
    soldFormat: l.format,
  }));
}

/**
 * The size a title names ("... Size L", "Mens 34x30", "Sz 2XL", "Shirt XL").
 * For sales made before Listflow, where no item was saved. null = not said.
 */
export function sizeFromTitle(title: string): string | null {
  const t = ` ${title.replace(/[’']/g, "").replace(/[^A-Za-z0-9/. -]+/g, " ").replace(/\s+/g, " ")} `;
  const named = t.match(/ (?:size|sz)\.? ?(\d?X{1,4}[LS]T?|\d{1,2}XL?T?|[SML]T?|small|medium|large|\d{1,2}(?: ?x ?\d{2})?)(?= )/i);
  if (named) return named[1].toUpperCase();
  const waist = t.match(/ (?:W)?(\d{2}) ?x ?L?(\d{2})(?= )/i);
  if (waist) return `${waist[1]}x${waist[2]}`;
  const big = t.match(/ (\dXLT?|X{1,4}L|LT|XLT|XS)(?= )/);
  if (big) return big[1];
  const word = t.match(/ (X-Large|Extra Large|Small|Medium|Large)(?= )/i);
  if (word) return /^(x-large|extra large)$/i.test(word[1]) ? "XL" : word[1][0].toUpperCase();
  const letter = t.match(/ (?:mens?|womens?|ladies|adult) ([SML])(?= )/i) ?? t.match(/ ([SML]) $/);
  return letter ? letter[1].toUpperCase() : null;
}

/** What the seller's own item says about a sold listing. */
export interface SoldDraft {
  brand: string | null;
  item_type: string | null;
  size: string | null;
  condition: string | null;
  lot_items: unknown;
  thumbnail_url: string | null;
  ebay_listed_at: string | null;
  suggested_price: number | string | null;
  sold_at: string | null;
}

export interface HistoryRow {
  user_id: string; sale_key: string; listing_id: string; order_id: string | null; title: string;
  brand: string | null; item_type: string | null; size: string | null; condition: string | null;
  price: number; qty: number; sold_at: string; refunded: boolean; is_lot: boolean; thumbnail: string | null;
  listed_at: string | null; asking_price: number | null; sold_format: string | null; updated_at: string;
}

const RECENT_MS = 3 * 86_400_000;

/**
 * A row to save. `before` = the row already saved: what it knew about the
 * item is kept (the draft may have been deleted or re-priced since), only
 * the sale itself (price, refund) follows eBay.
 */
export function historyRow(userId: string, s: SoldLine, d: SoldDraft | undefined, before: Partial<HistoryRow> | undefined, now: number): HistoryRow {
  const sold = Date.parse(s.soldAt);
  const listed = d?.ebay_listed_at && Date.parse(d.ebay_listed_at) <= sold ? d.ebay_listed_at : null;
  // The item's price is only "what was asked" while it still is the price it sold at.
  const price = Number(d?.suggested_price);
  const asking = d && price > 0 && (d.sold_at || now - sold < RECENT_MS) ? r2(price) : null;
  return {
    user_id: userId, sale_key: s.key, listing_id: s.listingId, order_id: s.orderId || null, title: s.title || before?.title || "",
    brand: before?.brand ?? d?.brand ?? null,
    item_type: before?.item_type ?? d?.item_type ?? null,
    size: before?.size ?? (d?.size || sizeFromTitle(s.title)),
    condition: before?.condition ?? d?.condition ?? null,
    price: s.price, qty: s.qty, sold_at: s.soldAt, refunded: s.refunded,
    is_lot: before?.is_lot || (Array.isArray(d?.lot_items) && d.lot_items.length > 0),
    thumbnail: d?.thumbnail_url ?? before?.thumbnail ?? null,
    listed_at: before?.listed_at ?? listed,
    asking_price: before?.asking_price ?? asking,
    sold_format: s.soldFormat ?? before?.sold_format ?? null,
    updated_at: new Date(now).toISOString(),
  };
}

/** Where the saver left off (app_settings.sale_history_state). */
export interface SaleHistoryState {
  /** Changes up to here are saved. */
  savedTo?: string;
  /** The one-time two-year read: a fixed window, `offset` orders done. */
  backfill?: { from: string; to: string; offset: number; done?: boolean };
  /** Last problem written to App health (at most one a day). */
  warnedAt?: string;
}

const iso = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : undefined);

export function parseHistoryState(raw: unknown): SaleHistoryState {
  const r = obj(raw), b = obj(r.backfill);
  const from = iso(b.from), to = iso(b.to);
  return {
    ...(iso(r.savedTo) ? { savedTo: iso(r.savedTo) } : {}),
    ...(iso(r.warnedAt) ? { warnedAt: iso(r.warnedAt) } : {}),
    ...(from && to ? { backfill: { from, to, offset: Math.max(0, Math.floor(Number(b.offset)) || 0), ...(b.done === true ? { done: true } : {}) } } : {}),
  };
}
