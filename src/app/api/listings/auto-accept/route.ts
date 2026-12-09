import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { reviseListingAutoAccept } from "@/lib/ebay-price";
import { applyAutoAcceptBulk } from "@/lib/auto-accept-bulk-server";
import { isValidAutoAcceptPct } from "@/lib/offer-auto-accept";
import { invalidateListingsAround } from "@/lib/ebay-listings";

export const runtime = "nodejs";
export const maxDuration = 60;

// Plan item 23 bulk tool: POST {confirm: true, remove?: true, offset?} applies
// the saved auto-accept % (Settings → Automation) to live listings with Best
// Offer on, or removes it. Pressed by the seller; never automatic.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => null)) as { confirm?: unknown; remove?: unknown; offset?: unknown } | null;
  if (body?.confirm !== true) return NextResponse.json({ error: "Confirm first." }, { status: 400 });
  const offset = typeof body.offset === "number" && Number.isInteger(body.offset) && body.offset >= 0 ? body.offset : 0;
  let pct: number | null = null;
  if (body.remove !== true) {
    const { data, error } = await auth.supabase.from("app_settings").select("offer_auto_accept_pct").eq("user_id", auth.user.id).maybeSingle();
    const v = error ? null : (data as { offer_auto_accept_pct?: number | null } | null)?.offer_auto_accept_pct ?? null;
    if (!isValidAutoAcceptPct(v)) return NextResponse.json({ error: "Turn on auto-accept and pick a % first." }, { status: 400 });
    pct = v;
  }
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  invalidateListingsAround(auth.user.id);
  try {
    const r = await ebayContext.run(connection, () => applyAutoAcceptBulk({ db: auth.supabase, userId: auth.user!.id, pct, offset, revise: reviseListingAutoAccept, budgetMs: 40_000 }));
    return NextResponse.json(r, { status: r.rateLimited ? 429 : 200 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
