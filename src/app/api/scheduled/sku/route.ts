import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { tradingRequest, isValidEbayItemId } from "@/lib/ebay-inventory";
import { parseTradingResponse } from "@/lib/trading-listing";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { decodeEntities } from "@/lib/html-entities";
import { skuOnlyXml } from "@/lib/schedule-time";
import { findLiveSkuHolder } from "@/lib/sku-live";
import { liveSkuText, normSku } from "@/lib/sku-live-core";
import { skuHolder, skuTakenMessage } from "@/lib/sku-holder";
import { cleanSku, duplicateTargets } from "@/lib/scheduled-list";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CHANGES = 100;

type Change = { draftId: string; to: string };
/** "block" = can't be saved; "take" = on an unlisted draft (can be moved here); "live" = on another live/scheduled listing (ask first). */
type Problem = { draftId: string; to: string; level: "block" | "take" | "live"; message: string };

function parseChanges(v: unknown): Change[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_CHANGES) return null;
  const out: Change[] = [];
  for (const c of v) {
    const draftId = typeof c?.draftId === "string" && UUID_RE.test(c.draftId) ? c.draftId : null;
    const to = typeof c?.to === "string" ? cleanSku(c.to) : "";
    if (!draftId || !to) return null;
    out.push({ draftId, to });
  }
  return out;
}

// POST /api/scheduled/sku: change the SKU (Custom label) of listings that
// are scheduled on eBay (Sel, Dec 18, 2026).
//  { mode: "check", changes: [{ draftId, to }] } → { problems } (changes nothing)
//  { mode: "apply", changes: [one], take?: true, confirmLive?: true } → saves it
//    on the draft, then sends ONLY the SKU to eBay (ReviseFixedPriceItem with
//    ItemID + SKU). If eBay refuses, the draft goes back to its old SKU.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  let body: { mode?: unknown; changes?: unknown; take?: unknown; confirmLive?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }); }
  const changes = parseChanges(body.changes);
  if (!changes) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });

  const ids = [...new Set(changes.map((c) => c.draftId))];
  const { data: rows, error: readError } = await auth.supabase
    .from("drafts")
    .select("id, custom_sku, ebay_listing_id, ebay_scheduled_for, sold_at, lot_parent_id")
    .eq("user_id", userId)
    .in("id", ids);
  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  const own = new Map(((rows ?? []) as Array<{ id: string; custom_sku: string | null; ebay_listing_id: string | null; ebay_scheduled_for: string | null; sold_at: string | null }>).map((r) => [r.id, r]));
  for (const c of changes) {
    const r = own.get(c.draftId);
    if (!r) return NextResponse.json({ error: "Item not found." }, { status: 404 });
    if (!r.ebay_listing_id || !isValidEbayItemId(String(r.ebay_listing_id))) return NextResponse.json({ error: "That item isn't on eBay yet. Change its SKU in Drafts." }, { status: 400 });
  }
  const connection = await requireEbayConnection(auth).catch(() => null);

  if (body.mode === "check") {
    const problems: Problem[] = [];
    const dup = duplicateTargets(changes);
    // A number held by another item in this same change list is fine: it's
    // freed first (applyOrder on the phone).
    const leaving = new Set(changes.map((c) => normSku(own.get(c.draftId)?.custom_sku)));
    const inPlan = new Set(ids);
    const targets = [...new Set(changes.map((c) => c.to))];
    const { data: holders } = await auth.supabase
      .from("drafts")
      .select("id, title, custom_sku, ebay_listing_id, ebay_scheduled_for, lot_parent_id")
      .eq("user_id", userId)
      .in("custom_sku", [...new Set([...targets, ...targets.map((t) => t.toUpperCase()), ...targets.map((t) => t.toLowerCase())])]);
    const check = async (c: Change) => {
      if (dup.has(normSku(c.to))) {
        problems.push({ ...c, level: "block", message: `SKU ${c.to} is on more than one item in this change.` });
        return;
      }
      const other = ((holders ?? []) as Array<{ id: string; title: string | null; custom_sku: string | null; ebay_listing_id: string | null; ebay_scheduled_for: string | null; lot_parent_id: string | null }>)
        .find((h) => normSku(h.custom_sku) === normSku(c.to) && !inPlan.has(h.id));
      if (other) {
        const h = skuHolder(other);
        problems.push({ ...c, level: h.canTake ? "take" : "block", message: skuTakenMessage(c.to, h) });
        return;
      }
      if (leaving.has(normSku(c.to))) return;
      const self = { draftId: c.draftId, listingId: String(own.get(c.draftId)!.ebay_listing_id) };
      const live = connection
        ? await ebayContext.run(connection, () => findLiveSkuHolder(auth.supabase, userId, c.to, self))
        : await findLiveSkuHolder(auth.supabase, userId, c.to, self, { ebay: false });
      if (live.status === "live" && !(live.holder.draftId && inPlan.has(live.holder.draftId))) {
        problems.push({ ...c, level: "live", message: liveSkuText(c.to, live.holder).message });
      }
    };
    // eBay's active list is cached, so these are cheap after the first.
    for (const c of changes) await check(c);
    return NextResponse.json({ problems });
  }

  if (body.mode !== "apply" || changes.length !== 1) return NextResponse.json({ error: "Send one change at a time." }, { status: 400 });
  if (!connection) return NextResponse.json({ error: "eBay isn't connected. Reconnect it in Settings.", connect: true }, { status: 200 });
  const c = changes[0];
  const row = own.get(c.draftId)!;
  const listingId = String(row.ebay_listing_id);
  const from = row.custom_sku;
  if (normSku(from) === normSku(c.to)) return NextResponse.json({ success: true, sku: c.to });

  const values: Record<string, unknown> = { custom_sku: c.to };
  if (body.confirmLive === true) values.sku_live_ok = c.to;
  const save = () => auth.supabase.from("drafts").update(values).eq("id", c.draftId).eq("user_id", userId).select("id").maybeSingle();
  let { error } = await save();
  if (error && error.code === "42703" && values.sku_live_ok) {
    // sku_live_ok column not there yet (migration 079): save without it.
    delete values.sku_live_ok;
    ({ error } = await save());
  }
  if (error && error.code === "23505") {
    const { data: other } = await auth.supabase
      .from("drafts")
      .select("id, title, ebay_listing_id, ebay_scheduled_for, lot_parent_id")
      .eq("user_id", userId)
      .eq("custom_sku", c.to)
      .neq("id", c.draftId)
      .limit(1);
    const h = other?.[0] ? skuHolder(other[0]) : null;
    if (h?.canTake && body.take === true) {
      const { data: freed } = await auth.supabase
        .from("drafts")
        .update({ custom_sku: null })
        .eq("id", h.id)
        .eq("user_id", userId)
        .eq("custom_sku", c.to)
        .is("ebay_listing_id", null)
        .is("ebay_scheduled_for", null)
        .is("lot_parent_id", null)
        .select("id");
      if (freed?.length) ({ error } = await save());
    }
    if (error?.code === "23505") return NextResponse.json({ error: skuTakenMessage(c.to, h), skuHolder: h }, { status: 409 });
  }
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  invalidateListingsAround(userId);
  return ebayContext.run(connection, async () => {
    let ebayError: string | null = null;
    try {
      const r = parseTradingResponse((await tradingRequest("ReviseFixedPriceItem", skuOnlyXml(listingId, c.to))).body);
      if (!r.ok) {
        const e = r.errors[0];
        ebayError = decodeEntities(e?.long || e?.short || "eBay didn't take the new SKU.");
      }
    } catch (err) {
      ebayError = (err as Error).message || "eBay didn't answer.";
    }
    if (ebayError) {
      // Keep Listflow and eBay the same: put the old SKU back.
      await auth.supabase.from("drafts").update({ custom_sku: from }).eq("id", c.draftId).eq("user_id", userId).eq("custom_sku", c.to);
      return NextResponse.json({ error: `eBay didn't change the SKU: ${ebayError}` }, { status: 400 });
    }
    return NextResponse.json({ success: true, sku: c.to });
  });
}
