import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { nextInRun } from "@/lib/card-search";

export const runtime = "nodejs";

// GET /api/drafts/skus?codes=1751,1752
// Which of these SKUs another draft of yours already holds (any draft, also
// listed or in the bin: the database keeps each SKU unique). The batch's SKU
// run check never renumbers a card onto one of these (advisor plan, Dec 12).
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  // ?next=1: the number after the seller's newest run of SKUs (Dec 22: a
  // batch with no SKU photos is numbered in one tap; the seller sees and can
  // change the start). Only a suggestion: nothing is saved here.
  if (new URL(req.url).searchParams.get("next") === "1") {
    const { data, error } = await auth.supabase.from("drafts").select("custom_sku").eq("user_id", auth.user.id)
      .not("custom_sku", "is", null).order("created_at", { ascending: false }).limit(60);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ next: nextInRun(((data ?? []) as { custom_sku: string | null }[]).map((r) => r.custom_sku)) }, { headers: { "Cache-Control": "no-store" } });
  }
  const codes = [...new Set((new URL(req.url).searchParams.get("codes") ?? "").split(",").map((s) => s.trim()).filter((s) => /^[\w-]{1,50}$/.test(s)))].slice(0, 300);
  if (!codes.length) return NextResponse.json({ used: [] }, { headers: { "Cache-Control": "no-store" } });
  const { data, error } = await auth.supabase.from("drafts").select("id, custom_sku").eq("user_id", auth.user.id).in("custom_sku", codes);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const used = ((data ?? []) as { id: string; custom_sku: string | null }[]).filter((r) => r.custom_sku).map((r) => ({ sku: String(r.custom_sku), draftId: r.id }));
  return NextResponse.json({ used }, { headers: { "Cache-Control": "no-store" } });
}
