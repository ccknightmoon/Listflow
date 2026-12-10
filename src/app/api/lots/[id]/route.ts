// GET -> the pieces of a lot (SKU, bin, photo) for the lot draft screen.
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { lotPieces } from "@/lib/lots-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  const map = await lotPieces(auth.supabase as never, auth.user.id, [id]);
  return NextResponse.json({ pieces: map[id] ?? [] });
}
