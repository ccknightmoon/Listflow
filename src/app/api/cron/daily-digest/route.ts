import { NextRequest, NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { runDailyDigest } from "@/lib/daily-digest-server";

export const runtime = "nodejs";

// Manual trigger (cron secret). The hourly automation call
// (/api/cron/snapshot-listings) runs the same digest every hour.
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization");
  if (!expected || authHeader !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runDailyDigest(getServiceClient()));
  } catch (err) {
    console.error("[api/cron/daily-digest] failed:", err);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
