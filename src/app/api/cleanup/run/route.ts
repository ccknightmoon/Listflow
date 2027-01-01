import { NextRequest, NextResponse } from "next/server";
import { isWorkerAuthorized } from "@/lib/jobs/trigger";
import { getServiceClient } from "@/lib/supabase-service";
import { runCleanup, startCleanup } from "@/lib/listing-cleanup-server";

export const runtime = "nodejs";
export const maxDuration = 60;

// Background worker of "Clean up listings". Server to server only (worker
// secret). Stops early and hands over to a fresh call while work remains.
export async function POST(req: NextRequest) {
  if (!isWorkerAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  const r = await runCleanup(getServiceClient());
  if (r.more) await startCleanup(req.nextUrl.origin);
  return NextResponse.json(r);
}
