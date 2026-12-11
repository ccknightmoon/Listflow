import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";

export const runtime = "nodejs";

// POST { id }: the seller says this item has no tag (ripped out / never had
// one). Saved on the draft (item_specifics.noTag) so the "Fix brand & size"
// list stops asking about it. Listflow only; nothing changes on eBay.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof b?.id === "string" && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null;
  if (!id) return NextResponse.json({ error: "Missing item." }, { status: 400 });
  const { data, error } = await auth.supabase.from("drafts").select("item_specifics").eq("id", id).eq("user_id", auth.user.id).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Item not found." }, { status: 404 });
  const cur = data.item_specifics && typeof data.item_specifics === "object" ? (data.item_specifics as Record<string, unknown>) : {};
  const { error: upErr } = await auth.supabase.from("drafts").update({ item_specifics: { ...cur, noTag: true } }).eq("id", id).eq("user_id", auth.user.id);
  if (upErr) return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
