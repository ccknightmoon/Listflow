import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { UUID_RE } from "@/lib/jobs/server";
import { batchItems, sessionDraftIds, type BatchItemRow } from "@/lib/batch-items";

export const runtime = "nodejs";

// GET /api/batch-items?batch=<server batch id>[,<id>…] | ?session=<in-app batch id>
// -> the batch's items (SKU, title, picture, listed/scheduled/draft, eBay
// link), lowest SKU first. Finished in-app batches keep their draft list
// when closed, so they can still be opened (Dec 16).
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const batch = req.nextUrl.searchParams.get("batch");
  const session = req.nextUrl.searchParams.get("session");
  let ids: string[] = [];
  // Several ids (comma list) = a batch rebuilt from its listing runs (Dec 16).
  const batchIds = (batch ?? "").split(",").filter(Boolean).slice(0, 10);
  if (batchIds.length && batchIds.every((b) => UUID_RE.test(b))) {
    const { data, error } = await auth.supabase.from("listing_jobs").select("kind, draft_id, input").eq("user_id", userId).in("batch_id", batchIds).in("kind", ["analyze", "publish"]).limit(1000);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const j of (data ?? []) as Array<{ kind: string; draft_id: string | null; input: Record<string, unknown> | null }>) {
      const id = j.draft_id ?? (typeof j.input?.draftId === "string" ? j.input.draftId : null);
      if (id && UUID_RE.test(id)) ids.push(id);
    }
  } else if (session && UUID_RE.test(session)) {
    const { data, error } = await auth.supabase.from("batch_sessions").select("draftIds:state->draftIds").eq("id", session).eq("user_id", userId).maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    ids = sessionDraftIds(data).filter((id) => UUID_RE.test(id));
  } else {
    return NextResponse.json({ error: "batch or session must be a UUID." }, { status: 400 });
  }
  ids = [...new Set(ids)].slice(0, 600);
  const rows: BatchItemRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await auth.supabase.from("drafts").select("id, custom_sku, title, thumbnail_url, ebay_listing_id, ebay_scheduled_for").eq("user_id", userId).in("id", ids.slice(i, i + 200));
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as BatchItemRow[]));
  }
  return NextResponse.json({ items: batchItems(rows), gone: ids.length - rows.length }, { headers: { "Cache-Control": "no-store" } });
}
