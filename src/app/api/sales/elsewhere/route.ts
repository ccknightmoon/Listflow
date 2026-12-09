import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";

export const runtime = "nodejs";

// Plan item 24: sales the seller marked "Sold on another site" in a period.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const from = Date.parse(req.nextUrl.searchParams.get("from") ?? "");
  const to = Date.parse(req.nextUrl.searchParams.get("to") ?? "");
  if (!Number.isFinite(from) || !Number.isFinite(to)) return NextResponse.json({ error: "from/to" }, { status: 400 });
  const { data, error } = await auth.supabase.from("drafts").select("id, title, sold_at, sold_elsewhere_platform, sold_elsewhere_price, cost_basis")
    .eq("user_id", auth.user.id).not("sold_elsewhere_platform", "is", null)
    .gte("sold_at", new Date(from).toISOString()).lt("sold_at", new Date(to).toISOString()).order("sold_at", { ascending: false }).limit(500);
  if (error) return NextResponse.json({ sales: [] });
  return NextResponse.json({ sales: (data ?? []).map((d) => ({ id: d.id, title: d.title, soldAt: d.sold_at, place: d.sold_elsewhere_platform, price: d.sold_elsewhere_price == null ? null : Number(d.sold_elsewhere_price), cost: d.cost_basis == null ? null : Number(d.cost_basis) })) });
}
