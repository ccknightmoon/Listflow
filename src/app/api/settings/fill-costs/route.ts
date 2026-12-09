import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { selectAllRows } from "@/lib/db-pages";
import { defaultCostFor, parseSpeedSettings } from "@/lib/speed-settings";

export const runtime = "nodejs";
export const maxDuration = 60;

// Review item 33: "enter costs once". Fills cost_basis on the seller's
// existing items (live, sold, drafts) that have NO cost yet, from their
// Default cost by item type. Never overwrites a cost; Listflow data only,
// nothing changes on eBay. GET = how many would be filled; POST = fill them.
async function plan(auth: Awaited<ReturnType<typeof requireUser>>) {
  const { supabase, user } = auth as { supabase: NonNullable<typeof auth.supabase>; user: { id: string } };
  const { data: st } = await supabase.from("app_settings").select("speed_settings").eq("user_id", user.id).maybeSingle();
  const speed = parseSpeedSettings((st as { speed_settings?: unknown } | null)?.speed_settings ?? null);
  const { data, error } = await selectAllRows<{ id: string; item_type: string | null }>(() =>
    supabase.from("drafts").select("id, item_type").eq("user_id", user.id).is("cost_basis", null), { maxRows: 20_000 });
  if (error) return { error: error.message };
  const byCost = new Map<number, string[]>();
  for (const d of data) {
    const c = defaultCostFor(speed, d.item_type);
    if (c == null) continue;
    byCost.set(c, [...(byCost.get(c) ?? []), d.id]);
  }
  return { byCost, missing: data.length, types: Object.keys(speed.defaultCosts).length };
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const p = await plan(auth);
  if ("error" in p) return NextResponse.json({ error: p.error }, { status: 500 });
  const fillable = [...p.byCost.values()].reduce((n, ids) => n + ids.length, 0);
  return NextResponse.json({ missing: p.missing, fillable, types: p.types });
}

export async function POST() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const p = await plan(auth);
  if ("error" in p) return NextResponse.json({ error: p.error }, { status: 500 });
  let filled = 0;
  for (const [cost, ids] of p.byCost) {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      // .is(null) again: a cost typed meanwhile is never overwritten.
      const { error } = await auth.supabase.from("drafts").update({ cost_basis: cost }).eq("user_id", auth.user.id).in("id", chunk).is("cost_basis", null);
      if (error) return NextResponse.json({ error: `Filled ${filled}, then stopped: ${error.message}`, filled }, { status: 500 });
      filled += chunk.length;
    }
  }
  return NextResponse.json({ filled });
}
