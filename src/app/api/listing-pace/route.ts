import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { loadPace } from "@/lib/listing-pace-server";

export const runtime = "nodejs";

// GET: Home "Listing pace" card (listed this week vs the seller's goal, drafts waiting). Read-only.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  try {
    return NextResponse.json(await loadPace(auth.supabase, auth.user.id), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Couldn't load." }, { status: 500 });
  }
}
