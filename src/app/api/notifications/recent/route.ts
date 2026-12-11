import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";

export const runtime = "nodejs";

// GET: the To do list (what the roundup alert opens): alerts from the last 48 hours, newest first.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const since = new Date(Date.now() - 48 * 3_600_000).toISOString();
  const { data, error } = await auth.supabase.from("notification_queue")
    .select("id, type, title, body, url, created_at, sent_at, delivered")
    .eq("user_id", auth.user.id).gte("created_at", since).neq("delivered", "merged")
    .order("created_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ items: [] });
  return NextResponse.json({ items: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}
