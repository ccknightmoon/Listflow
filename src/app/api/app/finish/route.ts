import { NextRequest, NextResponse } from "next/server";
import { logAppEvent } from "@/lib/app-events";
import { kickWorkerAfterResponse } from "@/lib/jobs/server";
import { parsePhoneBatch, photoGroupFile, withArrived } from "@/lib/phone-app";
import { phoneArrived, phoneUser } from "@/lib/phone-app-server";
import { PRIVATE_BUCKET } from "@/lib/private-photos";
import { getServiceClient } from "@/lib/supabase-service";

export const runtime = "nodejs";

// iPhone photo app: "that was the last one". Only speeds things up (the group
// job notices by itself). For a test run it counts the photos, then deletes
// exactly those test photos. `without` = photos the phone can't read at all
// (damaged, or stuck in iCloud): the batch goes on without them. `ms` (how long it took) goes to App health.
export async function POST(req: NextRequest) {
  const user = await phoneUser(req);
  if (user instanceof NextResponse) return user;
  const body = (await req.json().catch(() => null)) as { ms?: Record<string, unknown>; without?: unknown } | null;
  const b = parsePhoneBatch(body);
  if (typeof b === "string") return NextResponse.json({ error: b }, { status: 400 });
  const db = getServiceClient();
  try {
    const { have, bytes } = await phoneArrived(db, user.id, b.batchId, b.count, b.test);
    const missing = b.count - have.size;
    const ms = Object.fromEntries(Object.entries(body?.ms ?? {}).filter(([, v]) => typeof v === "number" && Number.isFinite(v)).slice(0, 8));
    await logAppEvent(db, user.id, { source: "server", level: missing ? "warning" : "info", code: b.test ? "phone_app.test" : "phone_app.sent", message: `iPhone app: ${have.size} of ${b.count} photos arrived${b.test ? " (test)" : ""}.`, detail: { batchId: b.batchId, count: b.count, missing, bytes, ...ms } }).catch(() => false);
    if (b.test) {
      const names = [...have].map((i) => `${user.id}/${photoGroupFile(b.batchId, i, true)}`);
      if (names.length) await db.storage.from(PRIVATE_BUCKET).remove(names);
    } else {
      const without = new Set(Array.isArray(body?.without) ? body.without : []);
      const open = Array.from({ length: b.count }, (_, i) => i).filter((i) => !have.has(i) && !without.has(i)).length;
      if (open === 0 && have.size > 0) {
        const job = () => db.from("listing_jobs");
        const mine = { user_id: user.id, batch_id: b.batchId, kind: "group", item_key: "batch" };
        const { data: row, error } = await job().select("input, status").match(mine).maybeSingle();
        if (error) throw new Error(error.message);
        const input = row?.input as Record<string, unknown> | undefined;
        if (input?.phone === true) {
          const { data: done, error: e2 } = await job().update({ input: withArrived(input, have), run_after: new Date().toISOString() }).match(mine).eq("status", "queued").select("id");
          if (e2) throw new Error(e2.message);
          if (!done?.length) return NextResponse.json({ arrived: have.size, missing: open, bytes, again: true }); // the queue is looking at it right now
        }
        kickWorkerAfterResponse(req.nextUrl.origin);
      }
      return NextResponse.json({ arrived: have.size, missing: open, bytes });
    }
    return NextResponse.json({ arrived: have.size, missing, bytes });
  } catch (e) {
    console.error("[app/finish]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't check the photos. Try again." }, { status: 503 });
  }
}
