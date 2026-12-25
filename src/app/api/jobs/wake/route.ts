import { NextRequest, NextResponse } from "next/server";
import { serviceDb } from "@/lib/jobs/supabase-store";
import { triggerWorker } from "@/lib/jobs/trigger";
import { handleWake } from "@/lib/jobs/wake";

export const runtime = "nodejs";
export const maxDuration = 15;

// Called by the database (pg_cron + pg_net, migration 081), never by the app.
// Public in src/proxy.ts: the token is the only way in.
export async function POST(req: NextRequest) {
  const r = await handleWake(req.headers.get("x-wake-token"), {
    verify: async (token) => {
      const { data, error } = await serviceDb().rpc("check_worker_wake_token", { p_token: token });
      return !error && data === true;
    },
    start: () => triggerWorker(process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin),
  });
  if (r.status === 200) console.log(JSON.stringify({ event: "jobs_wake", ...r.body }));
  return NextResponse.json(r.body, { status: r.status });
}
