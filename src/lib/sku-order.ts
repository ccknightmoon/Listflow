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
