import { NextRequest, NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { authClient } from "@/lib/phone-app-server";

export const runtime = "nodejs";

// iPhone photo app: sign in ({ email, password }) or renew ({ refreshToken }).
// Same lockout as /login: too many wrong passwords and the email waits.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { email?: unknown; password?: unknown; refreshToken?: unknown } | null;
  const auth = authClient().auth;
  const reply = (s: { access_token: string; refresh_token: string; expires_at?: number }, email?: string) =>
    NextResponse.json({ token: s.access_token, refreshToken: s.refresh_token, expiresAt: s.expires_at ?? 0, email });

  if (typeof body?.refreshToken === "string" && body.refreshToken) {
    const { data, error } = await auth.refreshSession({ refresh_token: body.refreshToken });
    if (data.session) return reply(data.session, data.user?.email);
    // Only a real "no" signs the phone out; a hiccup is tried again later.
    const denied = !!error?.status && error.status >= 400 && error.status < 500 && error.status !== 429;
    return NextResponse.json({ error: denied ? "Please sign in again." : "Couldn't reach Listflow. Try again.", signIn: denied }, { status: denied ? 401 : 503 });
  }

  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !password) return NextResponse.json({ error: "Enter your email and password." }, { status: 400 });
  const db = getServiceClient();
  const { data: lock } = await db.rpc("check_login_lockout", { p_email: email });
  const wait = lock?.[0] as { locked?: boolean; seconds_remaining?: number } | undefined;
  if (wait?.locked) return NextResponse.json({ error: `Too many tries. Wait ${Math.max(1, Math.ceil((wait.seconds_remaining ?? 60) / 60))} min and try again.` }, { status: 429 });
  const { data, error } = await auth.signInWithPassword({ email, password });
  if (!data.session) {
    if (error?.status === 400) {
      await db.rpc("record_failed_login", { p_email: email });
      return NextResponse.json({ error: "That email or password isn't right." }, { status: 401 });
    }
    return NextResponse.json({ error: "Couldn't sign in right now. Try again." }, { status: 503 });
  }
  await db.rpc("clear_login_attempts", { p_email: email });
  return reply(data.session, data.user?.email);
}
