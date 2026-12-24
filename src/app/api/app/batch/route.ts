import { NextRequest, NextResponse } from "next/server";
import { planGate } from "@/lib/billing/entitlements";
import { jobStore, queueAvailable } from "@/lib/jobs/server";
import { parsePhoneBatch, photoGroupFile, PHONE_PHOTO_BYTES } from "@/lib/phone-app";
import { phoneArrived, phoneUser } from "@/lib/phone-app-server";
import { PRIVATE_BUCKET, privatePhotoRef, privatePhotosEnabled } from "@/lib/private-photos";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { readUsage } from "@/lib/storage-usage";
import { getServiceClient } from "@/lib/supabase-service";

export const runtime = "nodejs";
export const maxDuration = 60;

// iPhone photo app: starts a batch, or carries on with one (same batchId).
// { batchId, count, times, need: [photo numbers], test? }
//   -> { have: [numbers already in], links: { number: signed upload link }, closed }
// The first call queues the batch's group job, which waits for the photos
// (processors.ts, phoneWait). test = nothing is queued and no draft is made.
export async function POST(req: NextRequest) {
  const user = await phoneUser(req);
  if (user instanceof NextResponse) return user;
  const gated = await planGate(user.id, "bulk");
  if (gated) return gated;
  const b = parsePhoneBatch(await req.json().catch(() => null));
  if (typeof b === "string") return NextResponse.json({ error: b }, { status: 400 });
  if (!privatePhotosEnabled() || !(await queueAvailable())) return NextResponse.json({ error: "Listflow can't take photos from the app right now." }, { status: 503 });
  const db = getServiceClient();
  try {
    const { have } = await phoneArrived(db, user.id, b.batchId, b.count, b.test);
    let closed = false;
    if (!b.test) {
      const { data: job, error } = await db.from("listing_jobs").select("input").eq("user_id", user.id).eq("batch_id", b.batchId).eq("kind", "group").eq("item_key", "batch").maybeSingle();
      if (error) throw new Error(error.message);
      // Already sorted with what had arrived: later photos need a batch of their own.
      if (job) closed = !(job.input as { phone?: unknown }).phone;
    }
    if (closed) return NextResponse.json({ have: [...have], links: {}, closed });
    if (have.size === 0) {
      const usage = await readUsage(db).catch(() => null);
      if (usage && usage.storage.bytes + b.count * PHONE_PHOTO_BYTES > usage.storage.limit) {
        return NextResponse.json({ error: `Listflow doesn't have room for ${b.count} more photos right now. Send fewer, or list some items first (their photos are cleared after listing).`, full: true }, { status: 507 });
      }
    }
    if (!b.test) {
      const { data: st } = await db.from("app_settings").select("speed_settings, auto_detect_item_dividers").eq("user_id", user.id).maybeSingle();
      const cards = parseSpeedSettings(st?.speed_settings ?? null).skuCardMode !== "off" || st?.auto_detect_item_dividers === true;
      const photoUrls = Array.from({ length: b.count }, (_, i) => privatePhotoRef(`${user.id}/${photoGroupFile(b.batchId, i)}`));
      await jobStore().enqueue([{
        user_id: user.id, batch_id: b.batchId, item_key: "batch", kind: "group",
        input: { photoUrls, times: b.times, source: "app", phone: true, ...(cards ? { cards: true } : {}) },
        run_after: new Date(Date.now() + 60_000).toISOString(),
      }]);
    }
    const links: Record<number, string> = {};
    const todo = b.need.filter((i) => !have.has(i));
    await Promise.all(Array.from({ length: 10 }, async (_, lane) => {
      for (let k = lane; k < todo.length; k += 10) {
        const { data, error } = await db.storage.from(PRIVATE_BUCKET).createSignedUploadUrl(`${user.id}/${photoGroupFile(b.batchId, todo[k], b.test)}`, { upsert: true });
        if (error) throw new Error(error.message);
        links[todo[k]] = data.signedUrl;
      }
    }));
    return NextResponse.json({ have: [...have], links, closed });
  } catch (e) {
    console.error("[app/batch]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't reach photo storage. Trying again usually helps." }, { status: 503 });
  }
}
