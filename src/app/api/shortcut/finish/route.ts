import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { PRIVATE_BUCKET, privatePhotoRef, privatePhotosEnabled } from "@/lib/private-photos";
import { hashUploadKey, keyFromHeader, pendingShortcutFiles, SHORTCUT_FILE_PREFIX } from "@/lib/shortcut-upload";
import { jobStore, kickWorkerAfterResponse, queueAvailable } from "@/lib/jobs/server";
import { logAppEvent } from "@/lib/app-events";
import { parseSpeedSettings } from "@/lib/speed-settings";

export const runtime = "nodejs";

// iPhone shortcut, last step: every photo uploaded since the last batch
// becomes one batch the server groups (AI) and analyses into drafts, the
// same queue a batch upload uses. Nothing is listed.
export async function POST(req: NextRequest) {
  const key = keyFromHeader(req.headers.get("authorization"));
  if (!key) return NextResponse.json({ error: "Missing or wrong upload key." }, { status: 401 });
  const db = getServiceClient();
  const { data: row } = await db.from("upload_keys").select("user_id, last_batch_at").eq("key_hash", hashUploadKey(key)).maybeSingle();
  if (!row) return NextResponse.json({ error: "This upload key isn't valid anymore." }, { status: 401 });
  if (!(await queueAvailable())) return NextResponse.json({ error: "Background processing is off right now. Open Listflow and upload from Photos instead." }, { status: 503 });
  const userId = String(row.user_id);
  const usePrivate = privatePhotosEnabled();
  const bucket = usePrivate ? PRIVATE_BUCKET : "photos";
  const { data: files, error } = await db.storage.from(bucket).list(userId, { search: SHORTCUT_FILE_PREFIX, limit: 1000, sortBy: { column: "name", order: "desc" } });
  if (error) return NextResponse.json({ error: `Couldn't read your photos: ${error.message}` }, { status: 500 });
  const names = pendingShortcutFiles((files ?? []).map((f) => f.name), (row.last_batch_at as string | null) ?? null);
  if (!names.length) return NextResponse.json({ ok: true, photos: 0, message: "No new photos to send." });
  const urls = names.map((n) => usePrivate ? privatePhotoRef(`${userId}/${n}`) : db.storage.from("photos").getPublicUrl(`${userId}/${n}`).data.publicUrl);
  const batchId = randomUUID();
  // SKU cards on (Settings → Photos, the default): the server reads them
  // with the same rules as the Batch Upload screen (Dec 12).
  const { data: st } = await db.from("app_settings").select("speed_settings, auto_detect_item_dividers").eq("user_id", userId).maybeSingle();
  const cards = parseSpeedSettings((st as { speed_settings?: unknown } | null)?.speed_settings ?? null).skuCardMode !== "off"
    || (st as { auto_detect_item_dividers?: unknown } | null)?.auto_detect_item_dividers === true;
  try {
    await jobStore().enqueue([{ user_id: userId, batch_id: batchId, item_key: "batch", kind: "group", input: { photoUrls: urls, source: "shortcut", ...(cards ? { cards: true } : {}) } }]);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  await db.from("upload_keys").update({ last_batch_at: new Date().toISOString(), last_used_at: new Date().toISOString() }).eq("user_id", userId);
  await logAppEvent(db, userId, { source: "server", level: "info", code: "shortcut.batch", message: `iPhone shortcut sent ${names.length} photos; drafts are being made.`, detail: { batchId, photos: names.length } }).catch(() => false);
  kickWorkerAfterResponse(req.nextUrl.origin);
  return NextResponse.json({ ok: true, photos: names.length, message: `Got ${names.length} photos. Drafts will be ready in Listflow in a few minutes.` });
}
