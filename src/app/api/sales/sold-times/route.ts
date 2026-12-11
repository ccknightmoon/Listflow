import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";

export const runtime = "nodejs";

// GET: when the seller's own items sold (last 365 days), for "best time to list".
// The phone works out the day/hour in its own time zone (src/lib/best-list-time.ts).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const { data, error } = await auth.supabase
    .from("drafts")
    .select("sold_at")
    .eq("user_id", auth.user.id)
    .not("sold_at", "is", null)
    .gte("sold_at", since)
    .order("sold_at", { ascending: false })
    .limit(500);
  if (error) return NextResponse.json({ error: "Couldn't load." }, { status: 500 });
  const soldAts = (data ?? []).map((r) => (r as { sold_at: string }).sold_at);
  return NextResponse.json({ soldAts }, { headers: { "Cache-Control": "private, max-age=600" } });
}
