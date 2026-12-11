// Better shipping weights from real label costs (advisor idea 3). Pure.
// Listings use eBay calculated shipping: the buyer pays what eBay quotes
// for the DECLARED package weight. If labels keep costing more than buyers
// paid, the preset weight is too low (the seller pays the gap); if buyers
// pay a lot more than the label, it's too high (shipping looks pricey).
// Only one-item orders with an eBay label are used. Suggestions are a
// rough nudge (postage isn't a straight line by weight) and change only
// the preset for NEW listings, and only when the seller taps Use.
import { presetFor, type ShippingPresetSettings } from "@/lib/shipping-presets";

export const WEIGHT_MIN_SALES = 3;
/** A gap counts when it's over 15% and at least $1 per order. */
export const WEIGHT_GAP_PCT = 15;
export const WEIGHT_GAP_MIN = 1;

export interface WeightSale { orderId: string | null; title: string; itemType: string | null; shippingPaid: number }
export interface WeightLedgerTx { type: string; orderId: string | null; refOrderId?: string | null; amountCents: number }

export interface WeightRow {
  key: string;
  label: string;
  sales: number;
  avgPaid: number;
  avgLabel: number;
  /** label − paid per order (+ = seller pays the gap). */
  gapEach: number;
  currentOz: number;
  suggestedOz: number | null;
  verdict: "low" | "high" | "ok" | "few";
  message: string;
}

export interface WeightReport { rows: WeightRow[]; matched: number; noLabel: number; multiItem: number }

const norm = (id: string | null | undefined) => (id ? id.trim().toUpperCase() : null);
const r2 = (x: number) => Math.round(x * 100) / 100;
const usd = (x: number) => `$${x.toFixed(2)}`;

export function weightReport(sales: WeightSale[], ledger: WeightLedgerTx[], presets: ShippingPresetSettings): WeightReport {
  // Net label cost per order (a voided label comes back as a credit).
  const labelCents = new Map<string, number>();
  for (const t of ledger) {
    if (t.type !== "SHIPPING_LABEL") continue;
    const id = norm(t.orderId ?? t.refOrderId);
    if (!id) continue;
    labelCents.set(id, (labelCents.get(id) ?? 0) - t.amountCents);
  }
  const lines = new Map<string, WeightSale[]>();
  for (const s of sales) {
    const id = norm(s.orderId);
    if (!id) continue;
    lines.set(id, [...(lines.get(id) ?? []), s]);
  }
  const groups = new Map<string, { paid: number; label: number; n: number }>();
  let matched = 0, noLabel = 0, multiItem = 0;
  for (const [id, ls] of lines) {
    if (ls.length > 1) { multiItem++; continue; }
    const cents = labelCents.get(id);
    if (!cents || cents <= 0) { noLabel++; continue; }
    const s = ls[0];
    const p = presetFor(s.itemType, s.title, presets);
    if (!p || !(s.shippingPaid >= 0)) continue;
    matched++;
    const g = groups.get(p.key) ?? { paid: 0, label: 0, n: 0 };
    g.paid += s.shippingPaid; g.label += cents / 100; g.n++;
    groups.set(p.key, g);
  }
  const rows: WeightRow[] = [];
  for (const [key, g] of groups) {
    const preset = presets.presets.find((p) => p.key === key)!;
    const avgPaid = r2(g.paid / g.n), avgLabel = r2(g.label / g.n);
    const gapEach = r2(avgLabel - avgPaid);
    const bigGap = Math.abs(gapEach) >= WEIGHT_GAP_MIN && Math.abs(gapEach) > (Math.min(avgPaid, avgLabel) || 1) * WEIGHT_GAP_PCT / 100;
    let verdict: WeightRow["verdict"] = g.n < WEIGHT_MIN_SALES ? "few" : !bigGap ? "ok" : gapEach > 0 ? "low" : "high";
    let suggestedOz: number | null = null;
    if (verdict === "low" || verdict === "high") {
      const ratio = avgPaid > 0 ? avgLabel / avgPaid : 1.5;
      const bounded = Math.min(1.5, Math.max(0.67, ratio));
      suggestedOz = Math.max(1, Math.ceil(preset.weightOz * bounded));
      if (suggestedOz === preset.weightOz) { suggestedOz = null; verdict = "ok"; }
    }
    const message = verdict === "few"
      ? `Only ${g.n} sale${g.n === 1 ? "" : "s"} with an eBay label so far. Need ${WEIGHT_MIN_SALES} to judge.`
      : verdict === "low"
        ? `Labels cost ${usd(avgLabel)} on average but buyers paid ${usd(avgPaid)}. You pay about ${usd(gapEach)} per sale. The weight looks too low.`
        : verdict === "high"
          ? `Buyers paid ${usd(avgPaid)} on average but labels cost ${usd(avgLabel)}. Shipping looks ${usd(-gapEach)} too high, which can scare buyers off.`
          : `Buyers pay about what the label costs (${usd(avgPaid)} vs ${usd(avgLabel)}). Looks right.`;
    rows.push({ key, label: preset.label, sales: g.n, avgPaid, avgLabel, gapEach, currentOz: preset.weightOz, suggestedOz, verdict, message });
  }
  const rank = { low: 0, high: 1, ok: 2, few: 3 } as const;
  rows.sort((a, b) => rank[a.verdict] - rank[b.verdict] || b.sales - a.sales);
  return { rows, matched, noLabel, multiItem };
}
