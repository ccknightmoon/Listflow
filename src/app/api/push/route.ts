import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { isValidSubscription, pushConfigured } from "@/lib/push";

export const runtime = "nodejs";

// Sale alerts (web push). GET: is it available + the public key.
// POST { subscription }: turn alerts on for THIS device. DELETE { endpoint }: off.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { count, error } = await auth.supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", auth.user.id);
  return NextResponse.json({
    configured: pushConfigured(),
    publicKey: pushConfigured() ? process.env.VAPID_PUBLIC_KEY : null,
    available: !error,
    devices: count ?? 0,
  });
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { subscription?: unknown } | null;
  if (!b || !isValidSubscription(b.subscription)) return NextResponse.json({ error: "Invalid subscription." }, { status: 400 });
  const s = b.subscription;
  // Replace any old row for this endpoint (a device re-subscribing).
  await auth.supabase.from("push_subscriptions").delete().eq("user_id", auth.user.id).eq("endpoint", s.endpoint);
  const { error } = await auth.supabase.from("push_subscriptions").insert({ user_id: auth.user.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth });
  if (error) return NextResponse.json({ error: /push_subscriptions/.test(error.message) ? "Sale alerts need a one-time database update (migration 046)." : "Couldn't turn alerts on." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (!b || typeof b.endpoint !== "string") return NextResponse.json({ error: "Missing endpoint." }, { status: 400 });
  await auth.supabase.from("push_subscriptions").delete().eq("user_id", auth.user.id).eq("endpoint", b.endpoint);
  return NextResponse.json({ ok: true });
}
