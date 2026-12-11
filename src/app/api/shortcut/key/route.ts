import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { getServiceClient } from "@/lib/supabase-service";
import { hashUploadKey, newUploadKey } from "@/lib/shortcut-upload";

export const runtime = "nodejs";

// Settings → Photos → iPhone shortcut. GET: is there a key (never the key
// itself). POST: make a new key (replaces the old one; shown once). DELETE:
// turn the shortcut off.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { data } = await auth.supabase.from("upload_keys").select("created_at, last_used_at, last_batch_at").eq("user_id", auth.user.id).maybeSingle();
  return NextResponse.json({ hasKey: !!data, ...(data ?? {}) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const key = newUploadKey();
  const db = getServiceClient();
  const { error } = await db.from("upload_keys").upsert({ user_id: auth.user.id, key_hash: hashUploadKey(key), created_at: new Date().toISOString(), last_used_at: null, last_batch_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return NextResponse.json({ error: "Couldn't make a key. Try again." }, { status: 500 });
  return NextResponse.json({ key }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  await getServiceClient().from("upload_keys").delete().eq("user_id", auth.user.id);
  return NextResponse.json({ ok: true });
}
