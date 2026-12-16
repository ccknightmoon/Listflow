// "List all" puts items on eBay in SKU order (Sel, Dec 12: the store and the
// shelf stay in step). Numbers compare as numbers (999 before 1000); items
// without a SKU go last, in batch order. Pure, tested.
export function inSkuOrder(indices: number[], skuOf: (i: number) => string | undefined | null): number[] {
  const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return indices
    .map((i, pos) => ({ i, pos, sku: (skuOf(i) ?? "").trim() }))
    .sort((a, b) => (a.sku && b.sku ? coll.compare(a.sku, b.sku) || a.pos - b.pos : a.sku ? -1 : b.sku ? 1 : a.pos - b.pos))
    .map((x) => x.i);
}

/** Staggered start times for a scheduled batch: one minute apart, in order. */
export function staggeredTimes(scheduleAt: string, count: number, stepMs = 60_000): string[] {
  const t = Date.parse(scheduleAt);
  if (!Number.isFinite(t)) return new Array(count).fill(scheduleAt);
  return Array.from({ length: count }, (_, k) => new Date(t + k * stepMs).toISOString());
}

/**
 * Jobs handed to the server queue in one go all get the same insert time,
 * and the queue takes them oldest first -- so a tie came out in random
 * order. Give each one its own time, a millisecond apart, in list order.
 */
export function stampInOrder<T extends object>(jobs: T[], base = Date.now()): Array<T & { created_at: string }> {
  return jobs.map((j, k) => ({ ...j, created_at: new Date(base + k).toISOString() }));
}

/** A publish waits at most this long for lower SKUs to go first (then it goes anyway). */
export const MAX_TURN_WAIT_MS = 45 * 60_000;

export interface LineEntry {
  sku: string | null;
  /** When that job can run (ms); now or earlier = any moment. */
  dueAt: number;
}

/**
 * Wait your turn (Sel, Dec 15): a batch goes on eBay lowest SKU first, so the
 * store's newest-first list reads in shelf order. Counts the batch's items
 * still on their way that should go before this one: a lower SKU, or any
 * SKU when this one has none (no SKU = last). Items not due for a long time
 * (MAX_TURN_WAIT_MS) don't hold it up. Pure, tested.
 */
export function aheadInLine(selfSku: string | null | undefined, others: LineEntry[], now: number): { ahead: number; first: string | null; waitMs: number } {
  const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const me = (selfSku ?? "").trim();
  const before = others.filter((o) => {
    const s = (o.sku ?? "").trim();
    if (!s || o.dueAt > now + MAX_TURN_WAIT_MS) return false;
    return me ? coll.compare(s, me) < 0 : true;
  });
  if (before.length === 0) return { ahead: 0, first: null, waitMs: 0 };
  const sorted = [...before].sort((a, b) => coll.compare(a.sku!.trim(), b.sku!.trim()));
  const soonest = Math.min(...before.map((o) => o.dueAt));
  const waitMs = Math.min(60_000, Math.max(3_000, soonest - now + 2_000));
  return { ahead: before.length, first: sorted[0].sku!.trim(), waitMs };
}

// One List tap in the batch screen waits its turn (Sel, Dec 16): the lowest
// SKU still open below this one, or null = list now. An item without a SKU
// never waits (it goes last only in "List all").
export function waitingFor(selfSku: string | null | undefined, openSkus: Array<string | null | undefined>): string | null {
  if (!(selfSku ?? "").trim()) return null;
  return aheadInLine(selfSku, openSkus.map((sku) => ({ sku: sku ?? null, dueAt: 0 })), 0).first;
}
