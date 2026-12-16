import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { UUID_RE } from "@/lib/jobs/server";
import { batchItems, sessionDraftIds, withLive, type BatchItem, type BatchItemRow } from "@/lib/batch-items";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { getLiveItem } from "@/lib/ebay-item";
import { syncDraftWithEbay } from "@/lib/ebay-sync";

// Listed items are read from eBay on every open, so the list shows the
// listing as it is now (eBay-app edits included), and the draft is synced.
const LIVE_MAX = 40;
const LIVE_CONCURRENCY = 5;
const LIVE_BUDGET_MS = 12_000;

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
  const items = batchItems(rows);
  const listed = new Map(rows.filter((r) => r.ebay_listing_id).map((r) => [r.id, String(r.ebay_listing_id)]));
  if (listed.size) {
    const connection = await requireEbayConnection(auth).catch(() => null);
    if (connection) {
      const todo = items.filter((it) => listed.has(it.draftId)).slice(0, LIVE_MAX);
      const stopAt = Date.now() + LIVE_BUDGET_MS;
      const byId = new Map<string, BatchItem>();
      let next = 0;
      await ebayContext.run(connection, async () => {
        const worker = async () => {
          while (next < todo.length && Date.now() < stopAt) {
            const it = todo[next++];
            const live = await getLiveItem(listed.get(it.draftId)!).catch(() => null);
            if (!live || "error" in live) continue; // keep Listflow's copy
            byId.set(it.draftId, withLive(it, live));
            // Bring the draft in step too (field by field; never blocks the answer on failure).
            await syncDraftWithEbay(auth.supabase, userId, it.draftId, { live }).catch(() => null);
          }
        };
        await Promise.all(Array.from({ length: Math.min(LIVE_CONCURRENCY, todo.length) }, worker));
      });
      for (let i = 0; i < items.length; i++) items[i] = byId.get(items[i].draftId) ?? items[i];
    }
  }
  return NextResponse.json({ items, gone: ids.length - rows.length }, { headers: { "Cache-Control": "no-store" } });
}
