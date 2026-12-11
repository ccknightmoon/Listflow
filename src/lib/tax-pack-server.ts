// Loads the tax pack inputs (logged expenses, stock on hand) for one seller.
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAllRows } from "@/lib/db-pages";
import { stockSnapshot, summarizeExpenses, type ExpenseRow, type ExpenseSummary, type StockSnapshot } from "@/lib/tax-pack";

const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export function toExpenseRow(d: Record<string, unknown>): ExpenseRow {
  return { id: String(d.id), spentOn: String(d.spent_on).slice(0, 10), kind: d.kind as ExpenseRow["kind"], miles: num(d.miles), amount: num(d.amount), note: (d.note as string) ?? null };
}

export async function loadExpenseRows(db: SupabaseClient, userId: string, period: { start: number; end: number }): Promise<ExpenseRow[]> {
  const from = new Date(period.start).toISOString().slice(0, 10);
  const to = new Date(period.end).toISOString().slice(0, 10);
  const { data } = await selectAllRows<Record<string, unknown>>(() => db.from("business_expenses").select("id, spent_on, kind, miles, amount, note").eq("user_id", userId).gte("spent_on", from).lt("spent_on", to).order("spent_on"), { maxRows: 20_000 });
  return data.map(toExpenseRow);
}

export async function loadTaxPack(db: SupabaseClient, userId: string, period: { start: number; end: number }): Promise<{ expenses: ExpenseSummary; stock: StockSnapshot }> {
  const [rows, drafts] = await Promise.all([
    loadExpenseRows(db, userId, period),
    selectAllRows<Record<string, unknown>>(() => db.from("drafts").select("created_at, ebay_listed_at, ebay_listing_id, sold_at, suggested_price, cost_basis").eq("user_id", userId).is("lot_items", null), { maxRows: 50_000 }),
  ]);
  const items = drafts.data.map((d) => {
    const created = String(d.created_at ?? "");
    const listedAt = (d.ebay_listed_at as string) ?? null;
    // eBay-app imports were added to Listflow after they went live: use the earlier date.
    const createdAt = listedAt && Date.parse(listedAt) < Date.parse(created) ? listedAt : created;
    return { createdAt, soldAt: (d.sold_at as string) ?? null, price: num(d.suggested_price), cost: num(d.cost_basis), listed: !!(listedAt || d.ebay_listing_id) };
  });
  return { expenses: summarizeExpenses(rows, period), stock: stockSnapshot(items, Math.min(period.end, Date.now())) };
}
