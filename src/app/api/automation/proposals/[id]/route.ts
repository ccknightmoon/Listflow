import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { getServiceClient } from "@/lib/supabase-service";
import { approveItems, skipItems } from "@/lib/approvals-server";
import { executeApproved } from "@/lib/approvals-exec";
import { parseApproveEdits } from "@/lib/approval-edits";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { kickWorkerAfterResponse } from "@/lib/jobs/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST {action: "approve" | "skip", itemIds?: string[], edits?: {choice, prices, offerPercent}}
// (no itemIds = all waiting items; edits = amounts the seller changed on the card)
// Approve runs only those items, after re-checking each still matches eBay.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown request." }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { action?: unknown; itemIds?: unknown; edits?: unknown } | null;
  const ids = Array.isArray(body?.itemIds) ? (body!.itemIds as unknown[]).filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)) : "all";
  if (Array.isArray(ids) && !ids.length) return NextResponse.json({ error: "Pick at least one item." }, { status: 400 });
  const db = getServiceClient();
  const userId = auth.user.id;
  if (body?.action === "skip") {
    const n = await skipItems(db, userId, id, ids);
    return NextResponse.json({ ok: true, skipped: n });
  }
  if (body?.action !== "approve") return NextResponse.json({ error: "Approve or skip?" }, { status: 400 });
  const edits = parseApproveEdits(body?.edits);
  if ("error" in edits) return NextResponse.json({ error: edits.error }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay isn't connected. Connect it in Settings, then approve.", connect: true }, { status: 400 });
  invalidateListingsAround(userId);
  const r = await approveItems(db, userId, id, ids, connection, executeApproved, Date.now(), edits);
  if (r.error) return NextResponse.json({ error: r.error }, { status: 409 });
  // "List drafts" approvals hand work to the background queue: start it now.
  if (r.done.length) kickWorkerAfterResponse(req.nextUrl.origin);
  return NextResponse.json({ ok: true, done: r.done.length, failed: r.failed.length, stale: r.stale.length, unchanged: r.unchanged ?? 0, reason: r.reason ?? null, failures: r.failed.slice(0, 10) });
}
