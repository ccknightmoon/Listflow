// GET -> lot ideas: cheap unlisted drafts grouped by kind + size (ask first: nothing changes).
// ?live=1 -> old (90+ days) cheap items still live on eBay (round 5 #9).
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { liveLotIdeasFor, lotIdeas, lotUnderFor } from "@/lib/lots-server";

export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const under = await lotUnderFor(auth.supabase as never, auth.user.id);
  const live = req.nextUrl.searchParams.get("live") === "1";
  const ideas = live ? await liveLotIdeasFor(auth.supabase as never, auth.user.id, under) : await lotIdeas(auth.supabase as never, auth.user.id, under);
  return NextResponse.json({ under, ideas });
}
