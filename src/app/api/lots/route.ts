// POST {draftIds} -> one lot draft made from those drafts ("List it or lot it").
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { uuidList } from "@/lib/input-validation";
import { makeLot } from "@/lib/lots-server";

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { draftIds?: unknown } | null;
  const ids = uuidList(body?.draftIds, 50);
  if (!ids) return NextResponse.json({ error: "Pick the items for the lot." }, { status: 400 });
  const r = await makeLot(auth.supabase as never, auth.user.id, ids);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ id: r.id, title: r.title, pieces: r.pieces });
}
