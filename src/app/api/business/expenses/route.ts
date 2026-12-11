import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { loadExpenseRows, toExpenseRow } from "@/lib/tax-pack-server";
import { parseExpense, summarizeExpenses } from "@/lib/tax-pack";
import { periodFor } from "@/lib/tax-export";

export const runtime = "nodejs";

// Miles + supplies log for the Taxes export (Listflow only; nothing goes to eBay).
// GET ?year=2026 -> entries + totals; POST {kind, spentOn, miles|amount, note}; DELETE ?id=
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const year = Number(new URL(req.url).searchParams.get("year") ?? new Date().getUTCFullYear());
  if (!Number.isInteger(year) || year < 2015 || year > 2100) return NextResponse.json({ error: "Pick a year." }, { status: 400 });
  const period = periodFor(year);
  const rows = await loadExpenseRows(auth.supabase, auth.user.id, period);
  return NextResponse.json(summarizeExpenses(rows, period), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const parsed = parseExpense(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { data, error } = await auth.supabase.from("business_expenses")
    .insert({ user_id: auth.user.id, spent_on: parsed.spentOn, kind: parsed.kind, miles: parsed.miles, amount: parsed.amount, note: parsed.note })
    .select("id, spent_on, kind, miles, amount, note").single();
  if (error || !data) return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  return NextResponse.json({ row: toExpenseRow(data) });
}

export async function DELETE(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Missing entry." }, { status: 400 });
  const { error } = await auth.supabase.from("business_expenses").delete().eq("id", id).eq("user_id", auth.user.id);
  if (error) return NextResponse.json({ error: "Couldn't delete that. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
