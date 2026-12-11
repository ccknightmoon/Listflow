import { NextRequest, NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { PRIVATE_BUCKET, privatePhotosEnabled } from "@/lib/private-photos";
import { hashUploadKey, imageKind, keyFromHeader, nextDayCount, shortcutFileName, SHORTCUT_MAX_BYTES } from "@/lib/shortcut-upload";

export const runtime = "nodejs";

// iPhone shortcut: one photo per call, raw image body (JPEG/PNG), private
// key in "Authorization: Bearer lf_...". Public route (no session cookie in
// Shortcuts); the key is the only way in. Stores the photo in the seller's
// own folder; /api/shortcut/finish turns the new photos into a batch.
export async function POST(req: NextRequest) {
  const key = keyFromHeader(req.headers.get("authorization"));
  if (!key) return NextResponse.json({ error: "Missing or wrong upload key." }, { status: 401 });
  const db = getServiceClient();
  const { data: row } = await db.from("upload_keys").select("user_id, day, day_count").eq("key_hash", hashUploadKey(key)).maybeSingle();
  if (!row) return NextResponse.json({ error: "This upload key isn't valid anymore. Make a new one in Listflow → Settings → Photos." }, { status: 401 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > SHORTCUT_MAX_BYTES) return NextResponse.json({ error: "Photo too big. Add \"Resize Image\" (width 1600) before uploading." }, { status: 413 });
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length === 0 || buf.length > SHORTCUT_MAX_BYTES) return NextResponse.json({ error: "Photo too big or empty. Add \"Resize Image\" (width 1600) and \"Convert Image\" to JPEG." }, { status: 413 });
  const kind = imageKind(buf);
  if (!kind) return NextResponse.json({ error: "Send a JPEG photo. Add \"Convert Image\" to JPEG in the shortcut." }, { status: 415 });
  const today = new Date().toISOString().slice(0, 10);
  const next = nextDayCount(row as { day: string | null; day_count: number | null }, today);
  if (next == null) return NextResponse.json({ error: "That's 600 photos today, the daily limit. Try again tomorrow." }, { status: 429 });
  const userId = String(row.user_id);
  const name = shortcutFileName(userId, kind);
  const bucket = privatePhotosEnabled() ? PRIVATE_BUCKET : "photos";
  const { error } = await db.storage.from(bucket).upload(name, buf, { contentType: kind === "png" ? "image/png" : "image/jpeg", upsert: false });
  if (error) return NextResponse.json({ error: `Couldn't save the photo: ${error.message}` }, { status: 500 });
  await db.from("upload_keys").update({ day: today, day_count: next, last_used_at: new Date().toISOString() }).eq("user_id", userId);
  return NextResponse.json({ ok: true });
}
