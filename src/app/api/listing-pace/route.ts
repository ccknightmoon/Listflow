import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { loadPace } from "@/lib/listing-pace-server";

export const runtime = "nodejs";

// GET ?tz=<Date.getTimezoneOffset()>: listed this week and per day vs the seller's goal, drafts waiting. Read-only.
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const raw = req.nextUrl.searchParams.get("tz");
  const tz = raw === null || raw === "" ? NaN : Number(raw);
  const tzOffsetMin = Number.isInteger(tz) && Math.abs(tz) <= 14 * 60 ? tz : null;
  try {
    return NextResponse.json(await loadPace(auth.supabase, auth.user.id, Date.now(), tzOffsetMin), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Couldn't load." }, { status: 500 });
  }
}
