// POST -> split a lot (not yet on eBay) back into single drafts.
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { splitLot } from "@/lib/lots-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  const r = await splitLot(auth.supabase as never, auth.user.id, id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ pieces: r.pieces });
}
