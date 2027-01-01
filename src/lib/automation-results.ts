// "What it earned" (round 5, Dec 11, 2026): for price drops and offers to
// watchers Listflow actually sent, how many of those items sold within 14
// days and for how much. Own data only (Listflow's logs + the seller's own
// sales). A plain count, not a claim that the change caused the sale. Pure.

export const RESULT_WINDOW_DAYS = 14;

export type ResultKind = "price_drops" | "watcher_offers";

export interface ActionRow { kind: ResultKind; listingId: string; at: string }
export interface SaleRow { listingId: string; soldAt: string; itemTotal: number }

export interface KindResult {
  kind: ResultKind;
  items: number;
  sold: number;
  revenue: number;
  /** Sent within the last 14 days and not sold yet: too soon to tell. */
  waiting: number;
  avgDaysToSell: number | null;
}

export function automationResults(actions: ActionRow[], sales: SaleRow[], now = Date.now()): KindResult[] {
  const win = RESULT_WINDOW_DAYS * 86_400_000;
  const salesBy = new Map<string, SaleRow[]>();
  for (const s of sales) {
    if (!s.listingId || !Number.isFinite(Date.parse(s.soldAt))) continue;
    const l = salesBy.get(s.listingId) ?? [];
    l.push(s);
    salesBy.set(s.listingId, l);
  }
  const out: KindResult[] = [];
  for (const kind of ["price_drops", "watcher_offers"] as const) {
    // One count per item: the first time Listflow acted on it in the period.
    const firstAt = new Map<string, number>();
    for (const a of actions) {
      if (a.kind !== kind) continue;
      const t = Date.parse(a.at);
      if (!Number.isFinite(t) || t > now) continue;
      const had = firstAt.get(a.listingId);
      if (had == null || t < had) firstAt.set(a.listingId, t);
    }
    let sold = 0, revenue = 0, waiting = 0, days = 0;
    for (const [id, t] of firstAt) {
      const hit = (salesBy.get(id) ?? []).find((s) => { const st = Date.parse(s.soldAt); return st >= t && st - t <= win; });
      if (hit) { sold++; revenue += Number.isFinite(hit.itemTotal) ? hit.itemTotal : 0; days += (Date.parse(hit.soldAt) - t) / 86_400_000; }
      else if (now - t < win) waiting++;
    }
    out.push({ kind, items: firstAt.size, sold, revenue: Math.round(revenue * 100) / 100, waiting, avgDaysToSell: sold ? Math.round((days / sold) * 10) / 10 : null });
  }
  return out;
}

export function resultLine(r: KindResult): string {
  const what = r.kind === "price_drops" ? "price drop" : "offer to watchers";
  if (!r.items) return `No ${r.kind === "price_drops" ? "price drops" : "offers to watchers"} sent in the last 60 days.`;
  const base = `${r.items} item${r.items === 1 ? "" : "s"} got ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what}: ${r.sold} sold within ${RESULT_WINDOW_DAYS} days ($${r.revenue.toFixed(2)})`;
  const avg = r.avgDaysToSell != null ? `, about ${r.avgDaysToSell} days after` : "";
  const wait = r.waiting ? `. ${r.waiting} still within the ${RESULT_WINDOW_DAYS} days` : "";
  return `${base}${avg}${wait}.`;
}
