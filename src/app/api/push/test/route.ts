import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { pushConfigured, sendPush } from "@/lib/push";

export const runtime = "nodejs";

// POST: Settings → Notifications → "Send a test". Goes to every device with alerts on, ignoring quiet hours.
export async function POST() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!pushConfigured()) return NextResponse.json({ error: "Phone alerts aren't set up on the server yet." }, { status: 503 });
  const sent = await sendPush(auth.supabase, auth.user.id, { title: "Test alert ✓", body: "Alerts work on this device.", url: "/settings?s=alerts" }).catch(() => 0);
  if (!sent) return NextResponse.json({ error: "No device has alerts on yet. Turn on alerts on this phone first." }, { status: 409 });
  return NextResponse.json({ sent });
}
