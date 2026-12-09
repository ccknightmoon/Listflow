import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { SESSION_CODE } from "@/lib/step-timing";
import { speedStats } from "@/lib/speed-stats";

export const runtime = "nodejs";

// GET: Home's "Your speed" card (plan item 29): last session + last 30 days.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { data, error } = await auth.supabase
    .from("app_events")
    .select("created_at, detail")
    .eq("user_id", auth.user.id)
    .eq("code", SESSION_CODE)
    .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .range(0, 999);
  if (error) return NextResponse.json({ last: null, month: null });
  return NextResponse.json(speedStats((data ?? []) as never));
}
