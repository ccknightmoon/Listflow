import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { planRefresh } from "@/lib/listing-refresh-server";
import type { DraftRow } from "@/lib/trading-publish";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST {draftId}: "Refresh listing" preview. Re-runs the current pipeline on
// a live item and returns every proposed change. Changes NOTHING on eBay or
// in the draft (the AI usage counter is the only thing it adds to).
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { draftId?: unknown } | null;
  const draftId = typeof body?.draftId === "string" && /^[0-9a-f-]{36}$/i.test(body.draftId) ? body.draftId : null;
  if (!draftId) return NextResponse.json({ error: "draftId required" }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true });
  const { data: draft } = await auth.supabase.from("drafts").select("*").eq("id", draftId).eq("user_id", auth.user.id).maybeSingle();
  if (!draft) return NextResponse.json({ error: "Item not found." }, { status: 404 });
  const ctx = { supabase: auth.supabase, userId: auth.user.id, connection, apiKey: process.env.OPENAI_API_KEY ?? null };
  try {
    const plan = await ebayContext.run(connection, () => planRefresh(ctx as never, draft as DraftRow));
    if ("error" in plan) return NextResponse.json(plan, { status: 400 });
    return NextResponse.json({ plan }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't prepare the refresh: ${(e as Error).message}` }, { status: 500 });
  }
}
