import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Public uptime check (Phase 3) for an outside monitor (UptimeRobot,
// Better Stack…): 200 when the app and the database answer, 503 when not.
// Shows nothing private -- no user data, no secrets, no switch values.
export async function GET() {
  const started = Date.now();
  let db: "ok" | "error" | "unconfigured" = "unconfigured";
  try {
    const { error } = await getServiceClient().from("app_settings").select("user_id", { count: "exact", head: true }).limit(1);
    db = error ? "error" : "ok";
  } catch {
    db = process.env.SUPABASE_SERVICE_ROLE_KEY ? "error" : "unconfigured";
  }
  const ok = db !== "error";
  return NextResponse.json(
    { ok, db, version: (process.env.VERCEL_GIT_COMMIT_SHA ?? "dev").slice(0, 7), ms: Date.now() - started },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
