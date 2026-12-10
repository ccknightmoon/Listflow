// GET -> lot ideas: cheap unlisted drafts grouped by kind + size (ask first: nothing changes).
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { lotIdeas, lotUnderFor } from "@/lib/lots-server";

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const under = await lotUnderFor(auth.supabase as never, auth.user.id);
  const ideas = await lotIdeas(auth.supabase as never, auth.user.id, under);
  return NextResponse.json({ under, ideas });
}
