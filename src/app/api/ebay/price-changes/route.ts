import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { isMissingRelation } from "@/lib/db-errors";
import { parsePriceChangeRecord, UNDO_WINDOW_DAYS } from "@/lib/price-undo";

export const runtime = "nodejs";

// "Undo last price change" (migration 056, price_change_batches). Only
// Listflow's own record of the old prices -- this route never calls eBay;
// the undo itself goes through /api/ebay/update-price like any price change.
// Before 056 is applied every call answers { available: false } and the page
// keeps the undo copy on the device instead.

const TABLE = "price_change_batches";

/** The newest bulk change from the last 7 days that hasn't been undone. */
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const since = new Date(Date.now() - UNDO_WINDOW_DAYS * 86_400_000).toISOString();
  const { data, error } = await auth.supabase
    .from(TABLE)
    .select("id, items, created_at, undone_at")
    .eq("user_id", auth.user.id)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) {
    if (isMissingRelation(error, TABLE)) return NextResponse.json({ available: false, change: null });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const row = data?.[0];
  const change = row ? parsePriceChangeRecord({ id: row.id, items: row.items, createdAt: row.created_at, undoneAt: row.undone_at }) : null;
  return NextResponse.json({ available: true, change });
}

/** Save a just-applied change: { id, createdAt, items }. */
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const rec = parsePriceChangeRecord(await req.json().catch(() => null));
  if (!rec) return NextResponse.json({ error: "Invalid price change" }, { status: 400 });
  const { error } = await auth.supabase.from(TABLE).insert({ id: rec.id, user_id: auth.user.id, items: rec.items, created_at: new Date().toISOString() });
  if (error) {
    if (isMissingRelation(error, TABLE)) return NextResponse.json({ available: false });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ available: true, saved: true });
}

/** Mark a change undone: { id }. */
export async function PATCH(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const { error } = await auth.supabase.from(TABLE).update({ undone_at: new Date().toISOString() }).eq("id", id).eq("user_id", auth.user.id);
  if (error) {
    if (isMissingRelation(error, TABLE)) return NextResponse.json({ available: false });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ available: true, undone: true });
}
