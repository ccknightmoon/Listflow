import { NextRequest, NextResponse, after } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { fetchAspectDefs } from "@/lib/ebay-aspects";
import { effectiveMode, mapSizeForDef } from "@/lib/size-mapping";
import { getServiceClient } from "@/lib/supabase-service";
import { cleanupView, loadFixes, newRows, scanLive, UNDO_DAYS, type FixRow } from "@/lib/listing-cleanup-store";
import { startCleanup } from "@/lib/listing-cleanup-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const noStore = { headers: { "Cache-Control": "no-store" } };

// GET: what was found, what's ready to OK, what was done. ?quick=1 skips the
// scan of every live listing (progress while the screen is open).
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const db = getServiceClient();
  const quick = req.nextUrl.searchParams.get("quick") === "1";
  const [fixes, scan] = await Promise.all([loadFixes(db, auth.user.id), quick ? null : scanLive(db, auth.user.id)]);
  if (fixes.missing) return NextResponse.json({ available: false }, noStore);
  if (fixes.error || scan?.error) return NextResponse.json({ error: "Couldn't load your listings." }, { status: 500 });
  return NextResponse.json(cleanupView(fixes.rows, scan), noStore);
}

type Body = { action?: unknown; ids?: unknown; limit?: unknown; brand?: unknown; size?: unknown };
const MOVES: Record<string, { from: FixRow["status"][]; to: FixRow["status"]; run: boolean }> = {
  approve: { from: ["ready"], to: "queued", run: true },
  skip: { from: ["ready", "look", "failed"], to: "skipped", run: false },
  back: { from: ["skipped"], to: "ready", run: false },
  again: { from: ["failed", "look", "nothing", "undone", "skipped"], to: "to_read", run: true },
  resend: { from: ["failed"], to: "queued", run: true },
  undo: { from: ["done"], to: "undo_queued", run: true },
};

// POST {action}:
//   check  {limit}      start looking at the next items (reads only)
//   approve {ids}       the seller's OK: these go to eBay
//   resend {ids}        an approved one that was refused: try the same change again
//   skip / back / again / undo {ids}
//   edit {ids:[one], brand?, size?}   correct a suggestion before sending it
//   go                  carry on if the worker stopped
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const db = getServiceClient();
  const b = ((await req.json().catch(() => null)) ?? {}) as Body;
  const action = String(b.action ?? "");
  const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200);
  const start = () => after(() => startCleanup(req.nextUrl.origin));
  const now = new Date().toISOString();

  if (action === "go") { start(); return NextResponse.json({ ok: true }); }

  if (action === "check") {
    const limit = Math.max(1, Math.min(2000, Math.floor(Number(b.limit) || 25)));
    const [fixes, scan] = await Promise.all([loadFixes(db, userId), scanLive(db, userId)]);
    if (fixes.error || scan.error) return NextResponse.json({ error: "Couldn't start. Try again." }, { status: 500 });
    const rows = newRows(userId, scan.found, new Set(fixes.rows.map((r) => r.draft_id)), limit);
    for (let n = 0; n < rows.length; n += 500) {
      const { error } = await db.from("listing_fixes").upsert(rows.slice(n, n + 500), { onConflict: "user_id,draft_id", ignoreDuplicates: true });
      if (error) return NextResponse.json({ error: "Couldn't start. Try again." }, { status: 500 });
    }
    start();
    return NextResponse.json({ ok: true, added: rows.length });
  }

  if (!ids.length) return NextResponse.json({ error: "Pick at least one item." }, { status: 400 });

  if (action === "edit") {
    const { data } = await db.from("listing_fixes").select("*").eq("user_id", userId).eq("draft_id", ids[0]).eq("status", "ready").maybeSingle();
    const row = data as FixRow | null;
    if (!row?.fix || !row.before) return NextResponse.json({ error: "This one isn't waiting any more." }, { status: 409 });
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : undefined);
    const brand = text(b.brand, 65), size = text(b.size, 50);
    const fix = { ...row.fix, set: { ...row.fix.set } };
    if (brand && fix.set.Brand) fix.set.Brand = [brand];
    if (size && fix.set.Size) {
      const conn = await requireEbayConnection(auth);
      if (!conn) return NextResponse.json({ error: "Connect eBay first.", connect: true });
      const { data: d } = await db.from("drafts").select("category_id:item_specifics->>categoryId").eq("id", ids[0]).eq("user_id", userId).maybeSingle();
      const defs = await ebayContext.run(conn, () => fetchAspectDefs(fix.category?.id ?? String((d as { category_id?: string } | null)?.category_id ?? "")));
      const def = defs.find((x) => x.name.toLowerCase() === "size");
      const strict = !!def && effectiveMode(def) === "SELECTION_ONLY";
      const v = strict ? def!.values.find((x) => x.toLowerCase() === size.toLowerCase()) ?? mapSizeForDef(size, def!, { brand: fix.set.Brand?.[0] })?.value : size;
      if (!v) return NextResponse.json({ error: `eBay doesn't have size ${size} in this category.` }, { status: 400 });
      fix.set.Size = [v];
    }
    const { error } = await db.from("listing_fixes").update({ fix, sure: true, notes: [], updated_at: now }).eq("user_id", userId).eq("draft_id", ids[0]).eq("status", "ready");
    return error ? NextResponse.json({ error: "Couldn't save." }, { status: 500 }) : NextResponse.json({ ok: true });
  }

  const m = MOVES[action];
  if (!m) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  let q = db.from("listing_fixes").update({ status: m.to, attempts: 0, run_after: now, error: null, updated_at: now })
    .eq("user_id", userId).in("draft_id", ids).in("status", m.from);
  // A suggestion put back must still have one; Undo only for a week.
  if (action === "back" || action === "approve" || action === "resend") q = q.not("fix", "is", null);
  if (action === "undo") q = q.not("undo", "is", null).gte("done_at", new Date(Date.now() - UNDO_DAYS * 86_400_000).toISOString());
  const { data, error } = await q.select("draft_id");
  if (error) return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  if (m.run && data?.length) start();
  return NextResponse.json({ ok: true, changed: data?.length ?? 0 });
}
