// Tax-ready export (Phase 2). Prep material for a CPA -- not tax advice.
// Pure: builds a CSV from the eBay Finances ledger (exact cents, the money
// source of truth) plus Listflow's item costs.
//
// Sections:
//  1. Summary for the period (Schedule C style): gross sales, refunds,
//     eBay selling fees, ad fees, shipping labels, other eBay charges, net
//     from eBay, cost of goods sold (items with a known cost), profit.
//  2. Every eBay money line (date, type, order, amount, fee).
//  3. Cost of goods sold: each sold item with its cost.
import { buildLedger, dollars, type LedgerTx, type PeriodRange } from "@/lib/ledger";
import type { ExpenseSummary, StockSnapshot } from "@/lib/tax-pack";

export interface SoldItemCost {
  listingId: string; title: string; soldAt: string; cost: number | null;
  /** "Sold on another site": where and for how much (entered by the seller). eBay Finances never sees these. */
  elsewherePlace?: string | null; elsewherePrice?: number | null;
}

/** Money from items marked "Sold on another site", in cents (the seller-entered price; blank = 0). */
export function otherSalesCents(sold: SoldItemCost[]): number {
  return sold.reduce((a, s) => a + (s.elsewherePlace && typeof s.elsewherePrice === "number" && s.elsewherePrice > 0 ? Math.round(s.elsewherePrice * 100) : 0), 0);
}

export function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  // Formula-injection guard for spreadsheet apps.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const row = (...cells: unknown[]) => cells.map(csvCell).join(",");
const money = (c: number) => dollars(c).toFixed(2);

export function periodFor(year: number, quarter?: number | null): PeriodRange & { label: string } {
  if (quarter && quarter >= 1 && quarter <= 4) {
    const start = Date.UTC(year, (quarter - 1) * 3, 1);
    const end = Date.UTC(year, quarter * 3, 1);
    return { start, end, label: `${year} Q${quarter}` };
  }
  return { start: Date.UTC(year, 0, 1), end: Date.UTC(year + 1, 0, 1), label: String(year) };
}

export function buildTaxCsv(o: { period: PeriodRange & { label: string }; ledger: LedgerTx[]; sold: SoldItemCost[]; truncated?: boolean; expenses?: ExpenseSummary; stock?: StockSnapshot }): { csv: string; summary: Record<string, number> } {
  const L = buildLedger(o.ledger, o.period);
  const line = (k: string) => L.lines.find((l) => l.key === k)?.cents ?? 0;
  const inPeriod = o.sold.filter((s) => { const t = Date.parse(s.soldAt); return t >= o.period.start && t < o.period.end; });
  const withCost = inPeriod.filter((s) => typeof s.cost === "number");
  const cogsC = withCost.reduce((a, s) => a + Math.round((s.cost as number) * 100), 0);
  const otherC = otherSalesCents(inPeriod);
  const summary = {
    grossSales: dollars(line("sales")),
    refunds: dollars(line("refunds")),
    ebayFees: dollars(line("fees")),
    adFees: dollars(line("ads")),
    shippingLabels: dollars(line("labels")),
    otherCharges: dollars(line("other_charges") + line("disputes") + line("adjustments") + line("credits") + line("unclassified")),
    netFromEbay: dollars(L.netCents),
    otherPlatformSales: dollars(otherC),
    cogs: dollars(cogsC),
    profit: dollars(L.netCents + otherC - cogsC),
    itemsSold: inPeriod.length,
    itemsMissingCost: inPeriod.length - withCost.length,
    ...(o.expenses ? {
      miles: o.expenses.miles,
      mileageDeduction: o.expenses.mileageDeduction,
      supplies: o.expenses.supplies,
      otherExpenses: o.expenses.other,
      profitAfterExpenses: dollars(L.netCents + otherC - cogsC) - o.expenses.mileageDeduction - o.expenses.supplies - o.expenses.other,
    } : {}),
    ...(o.stock ? { stockCount: o.stock.count, stockAskingValue: o.stock.askingValue, stockCostValue: o.stock.costValue, stockMissingCost: o.stock.missingCost, stockUnlisted: o.stock.unlisted } : {}),
  };
  if (typeof summary.profitAfterExpenses === "number") summary.profitAfterExpenses = Math.round(summary.profitAfterExpenses * 100) / 100;
  const out: string[] = [];
  out.push(row(`Listflow tax prep export — ${o.period.label}`));
  out.push(row("Prep material for your accountant, not tax advice. Money lines come from eBay Finances (exact)."));
  if (o.truncated) out.push(row("WARNING: eBay returned a partial list for this period; check totals against Seller Hub → Payments."));
  out.push("");
  out.push(row("Summary", "Amount (USD)"));
  out.push(row("Gross sales (before eBay fees)", money(line("sales"))));
  out.push(row("Refunds to buyers", money(line("refunds"))));
  out.push(row("eBay selling fees", money(line("fees"))));
  out.push(row("Promoted listing ad fees", money(line("ads"))));
  out.push(row("eBay shipping labels", money(line("labels"))));
  out.push(row("Other eBay charges/credits/adjustments", money(line("other_charges") + line("disputes") + line("adjustments") + line("credits") + line("unclassified"))));
  out.push(row("Net from eBay", money(L.netCents)));
  out.push(row("Cost of goods sold (items with a cost in Listflow)", money(-cogsC)));
  if (otherC) out.push(row("Sales on other sites (prices you entered with \"Sold on another site\")", money(otherC)));
  out.push(row(otherC ? "Profit (net from eBay plus other-site sales, minus COGS)" : "Profit (net from eBay minus COGS)", money(L.netCents + otherC - cogsC)));
  out.push(row("Items sold (tracked by Listflow)", String(inPeriod.length)));
  out.push(row("…of which missing a cost", String(summary.itemsMissingCost)));
  if (o.expenses) {
    const e = o.expenses;
    out.push(row(`Business miles (${e.miles} miles at the IRS standard rate${e.rateGuess ? "; newest known rate used, check with your accountant" : ""})`, (-e.mileageDeduction).toFixed(2)));
    out.push(row("Supplies (logged in Listflow)", (-e.supplies).toFixed(2)));
    out.push(row("Other business expenses (logged in Listflow)", (-e.other).toFixed(2)));
    out.push(row("Profit after these expenses", (summary.profitAfterExpenses ?? 0).toFixed(2)));
  }
  if (o.stock) {
    const s = o.stock;
    out.push("");
    out.push(row(`Unsold stock on hand on ${s.day}`));
    out.push(row("Listed items not sold", String(s.count)));
    out.push(row("…their asking prices added up", s.askingValue.toFixed(2)));
    out.push(row(`…cost of the ${s.withCost} with a cost entered`, s.costValue.toFixed(2)));
    out.push(row("…without a cost entered", String(s.missingCost)));
    out.push(row("Drafts never listed (also on hand)", String(s.unlisted)));
    out.push(row("Ending inventory is usually counted at what you paid (cost), not the asking price. Items deleted from Listflow aren't counted."));
  }
  out.push("");
  out.push(row("eBay money lines"));
  out.push(row("Date", "Type", "Fee type", "Order", "Amount", "eBay fee", "Memo"));
  for (const t of [...o.ledger].filter((t) => { const ms = Date.parse(t.date); return ms >= o.period.start && ms < o.period.end; }).sort((a, b) => a.date.localeCompare(b.date))) {
    out.push(row(t.date.slice(0, 10), t.type, t.feeType ?? "", t.orderId ?? "", money(t.amountCents), t.feeCents ? money(-t.feeCents) : "", t.memo ?? ""));
  }
  out.push("");
  out.push(row("Cost of goods sold"));
  out.push(row("Sold on", "eBay item", "Title", "Cost", "Where it sold", "Sale price (other site)"));
  for (const s of [...inPeriod].sort((a, b) => a.soldAt.localeCompare(b.soldAt))) {
    out.push(row(s.soldAt.slice(0, 10), s.listingId, s.title, typeof s.cost === "number" ? s.cost.toFixed(2) : "missing", s.elsewherePlace ? s.elsewherePlace : "eBay", s.elsewherePlace && typeof s.elsewherePrice === "number" ? s.elsewherePrice.toFixed(2) : ""));
  }
  if (o.expenses && o.expenses.rows.length) {
    out.push("");
    out.push(row("Miles and expenses log"));
    out.push(row("Date", "Kind", "Miles", "Amount", "Deduction", "Note"));
    for (const r of o.expenses.rows) out.push(row(r.spentOn, r.kind, r.miles ?? "", r.amount != null ? r.amount.toFixed(2) : "", r.deduction.toFixed(2), r.note ?? ""));
  }
  return { csv: out.join("\r\n") + "\r\n", summary };
}
