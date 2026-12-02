import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { applyRefresh } from "@/lib/listing-refresh-server";
import type { DraftRow } from "@/lib/trading-publish";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST {draftId, changes, baseHash, force?}: sends ONLY the ticked changes
// from a Refresh listing preview (ReviseFixedPriceItem: same item number,
// watchers and sales). Only ever called after the seller taps Update.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { draftId?: unknown; changes?: unknown; baseHash?: unknown; force?: unknown } | null;
  const draftId = typeof body?.draftId === "string" && /^[0-9a-f-]{36}$/i.test(body.draftId) ? body.draftId : null;
  if (!draftId) return NextResponse.json({ error: "draftId required" }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true });
  const { data: draft } = await auth.supabase.from("drafts").select("*").eq("id", draftId).eq("user_id", auth.user.id).maybeSingle();
  if (!draft) return NextResponse.json({ error: "Item not found." }, { status: 404 });
  const ctx = { supabase: auth.supabase, userId: auth.user.id, connection, apiKey: null };
  try {
    const r = await ebayContext.run(connection, () => applyRefresh(ctx as never, draft as DraftRow, body ?? {}));
    if (!r.ok) {
      const { status, ...rest } = r;
      return NextResponse.json(rest, { status, ...(rest.rateLimited ? { headers: { "Retry-After": "60" } } : {}) });
    }
    return NextResponse.json({ success: true, ...r });
  } catch (e) {
    return NextResponse.json({ error: `Update failed: ${(e as Error).message}` }, { status: 500 });
  }
}
