// Whole-store profit by month (release/v3): every eBay sale — Listflow items,
// eBay-app imports and sales Listflow never saw — straight from the eBay
// Finances ledger (exact cents), minus the cost of goods the seller entered.
// A sale with no cost entered is never counted as $0 cost silently: it's
// counted as "missing cost" so the profit line says what it covers.
// Prep material, not tax advice (same numbers as the Taxes export).
import { buildLedger, dollars, type LedgerTx } from "@/lib/ledger";
import { otherSalesCents, type SoldItemCost } from "@/lib/tax-export";

export interface MonthRow {
  month: string; // YYYY-MM
  grossSales: number;
  ebayCosts: number; // fees + ads + labels + refunds + other (negative)
  netFromEbay: number;
  /** Items marked "Sold on another site" (seller-entered prices). */
  otherSales?: number;
  cogs: number;
  profit: number;
  itemsSold: number;
  missingCost: number;
}

export function monthlyProfit(ledger: LedgerTx[], sold: SoldItemCost[], year: number, now = Date.now()): { months: MonthRow[]; total: MonthRow } {
  const months: MonthRow[] = [];
  for (let m = 0; m < 12; m++) {
    const start = Date.UTC(year, m, 1), end = Date.UTC(year, m + 1, 1);
    if (start > now) break;
    const L = buildLedger(ledger, { start, end });
    const sales = L.lines.find((l) => l.key === "sales")?.cents ?? 0;
    const inMonth = sold.filter((s) => { const t = Date.parse(s.soldAt); return t >= start && t < end; });
    const costed = inMonth.filter((s) => typeof s.cost === "number" && s.cost >= 0);
    const cogsC = costed.reduce((a, s) => a + Math.round((s.cost as number) * 100), 0);
    const otherC = otherSalesCents(inMonth);
    months.push({
      month: `${year}-${String(m + 1).padStart(2, "0")}`,
      grossSales: dollars(sales),
      ebayCosts: dollars(L.netCents - sales),
      netFromEbay: dollars(L.netCents),
      otherSales: dollars(otherC),
      cogs: dollars(cogsC),
      profit: dollars(L.netCents + otherC - cogsC),
      itemsSold: inMonth.length,
      missingCost: inMonth.length - costed.length,
    });
  }
  const sum = (k: keyof MonthRow) => Math.round(months.reduce((a, r) => a + ((r[k] as number | undefined) ?? 0), 0) * 100) / 100;
  const total: MonthRow = { month: String(year), grossSales: sum("grossSales"), ebayCosts: sum("ebayCosts"), netFromEbay: sum("netFromEbay"), otherSales: sum("otherSales"), cogs: sum("cogs"), profit: sum("profit"), itemsSold: sum("itemsSold"), missingCost: sum("missingCost") };
  return { months, total };
}
