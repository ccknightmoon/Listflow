import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { getServiceClient } from "@/lib/supabase-service";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { undoProposal } from "@/lib/approvals-undo-server";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST {itemIds?: string[]} -> puts the prices of a carried-out price-drop
// request back (all items, or the ones picked), within 7 days. Works while
// automations are paused: it only undoes what Listflow did.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown change." }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { itemIds?: unknown } | null;
  const ids = Array.isArray(body?.itemIds) ? (body!.itemIds as unknown[]).filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)) : "all";
  if (Array.isArray(ids) && !ids.length) return NextResponse.json({ error: "Pick at least one item." }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay isn't connected. Connect it in Settings, then undo.", connect: true }, { status: 400 });
  invalidateListingsAround(auth.user.id);
  const r = await undoProposal(getServiceClient(), auth.user.id, id, ids, connection);
  if (r.error) return NextResponse.json({ error: r.error }, { status: 409 });
  return NextResponse.json({ ok: true, total: r.total, done: r.done, failed: r.failed, skipped: r.skipped.length, message: r.message });
}
