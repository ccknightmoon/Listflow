// Server side of "List it or lot it" (see src/lib/lots.ts). Nothing here
// talks to eBay: making or splitting a lot only changes drafts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildLotDraft, lotProblems, suggestLots, liveLotIdeas, parseLotItems, LOT_MAX_ITEMS, type LotPiece } from "@/lib/lots";
import { buildPackageWeightAndSize } from "@/lib/shipping";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { selectAllRows } from "@/lib/db-pages";

const PIECE_COLUMNS =
  "id, title, item_type, size, brand, color, condition, flaws, material, vintage, suggested_price, cost_basis, photo_urls, thumbnail_url, custom_sku, bin_location, item_specifics, store_category_id, store_category_name, ebay_listing_id, lot_parent_id, lot_items, package_override";

type Row = LotPiece & { lot_items?: unknown; package_override?: unknown };

/** A piece's shipping weight: its own package, else the usual estimate. */
export function pieceWeightOz(p: Row): number | null {
  const o = p.package_override as { weightOz?: unknown } | null | undefined;
  const own = o && typeof o === "object" ? Number(o.weightOz) : NaN;
  if (Number.isFinite(own) && own > 0) return own;
  const pkg = buildPackageWeightAndSize(p.item_type ?? null, p.size ?? null, p.material ?? null, "typed", p.title ?? null);
  return pkg.weight.unit === "OUNCE" ? pkg.weight.value : pkg.weight.value * 16;
}

export async function lotUnderFor(db: SupabaseClient, userId: string): Promise<number> {
  const { data } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  return parseSpeedSettings((data as { speed_settings?: unknown } | null)?.speed_settings).lotUnder;
}

export type LotResult = { ok: true; id: string; title: string; pieces: number } | { ok: false; status: number; error: string };

/** Turns the picked drafts into one lot draft. All or nothing. */
export async function makeLot(db: SupabaseClient, userId: string, draftIds: string[]): Promise<LotResult> {
  const ids = [...new Set(draftIds)];
  if (ids.length < 2) return { ok: false, status: 400, error: "Pick at least 2 items." };
  if (ids.length > LOT_MAX_ITEMS) return { ok: false, status: 400, error: `A lot can have at most ${LOT_MAX_ITEMS} items.` };
  const { data, error } = await db.from("drafts").select(PIECE_COLUMNS).eq("user_id", userId).in("id", ids);
  if (error) return { ok: false, status: 500, error: error.message };
  const rows = (data ?? []) as Row[];
  if (rows.length !== ids.length) return { ok: false, status: 404, error: "Some of these items are gone (deleted or moved). Refresh and try again." };
  // Keep the seller's order (the first one picked leads the photos).
  const pieces = ids.map((id) => rows.find((r) => r.id === id)!).map((r) => ({ ...r, is_lot: parseLotItems(r.lot_items).length > 0 }));
  const problems = lotProblems(pieces);
  if (problems.length) return { ok: false, status: 400, error: problems[0] };

  const fields = buildLotDraft(pieces, pieceWeightOz);
  const row = { ...fields, user_id: userId, shipping_mode: "calculated" };
  let ins = await db.from("drafts").insert([row]).select("id").single();
  if (ins.error && ins.error.code === "23505" && /custom_sku/i.test(ins.error.message)) {
    // SKU text already used somewhere: list without it (publish assigns one); pieces keep theirs.
    ins = await db.from("drafts").insert([{ ...row, custom_sku: null }]).select("id").single();
  }
  if (ins.error || !ins.data) return { ok: false, status: 500, error: ins.error?.message ?? "Couldn't save the lot." };
  const lotId = (ins.data as { id: string }).id;

  // Claim the pieces only if nobody listed or lotted them meanwhile.
  const claim = await db
    .from("drafts")
    .update({ lot_parent_id: lotId })
    .eq("user_id", userId)
    .in("id", ids)
    .is("lot_parent_id", null)
    .is("ebay_listing_id", null)
    .select("id");
  if (claim.error || (claim.data ?? []).length !== ids.length) {
    await db.from("drafts").update({ lot_parent_id: null }).eq("user_id", userId).eq("lot_parent_id", lotId);
    await db.from("drafts").delete().eq("user_id", userId).eq("id", lotId);
    return { ok: false, status: 409, error: "One of these items just changed (listed or put in another lot). Refresh and try again." };
  }
  return { ok: true, id: lotId, title: fields.title, pieces: ids.length };
}

/** Puts the pieces back as single drafts and removes the lot draft. Only before it's listed. */
export async function splitLot(db: SupabaseClient, userId: string, lotId: string): Promise<{ ok: true; pieces: string[] } | { ok: false; status: number; error: string }> {
  const { data: lot, error } = await db.from("drafts").select("id, ebay_listing_id, ebay_scheduled_for").eq("user_id", userId).eq("id", lotId).maybeSingle();
  if (error) return { ok: false, status: 500, error: error.message };
  if (!lot) return { ok: false, status: 404, error: "Lot not found." };
  if ((lot as { ebay_listing_id?: string | null }).ebay_listing_id) {
    return { ok: false, status: 409, error: "This lot is on eBay. End the listing first, then split it." };
  }
  const freed = await db.from("drafts").update({ lot_parent_id: null }).eq("user_id", userId).eq("lot_parent_id", lotId).select("id");
  if (freed.error) return { ok: false, status: 500, error: freed.error.message };
  // The lot row is generated: delete it outright (its photos are the pieces' photos, never purged).
  const del = await db.from("drafts").delete().eq("user_id", userId).eq("id", lotId).is("ebay_listing_id", null);
  if (del.error) return { ok: false, status: 500, error: del.error.message };
  return { ok: true, pieces: ((freed.data ?? []) as Array<{ id: string }>).map((r) => r.id) };
}

export interface LotPieceView { id: string; title: string | null; sku: string | null; bin: string | null; thumbnail: string | null; price: number | null }

/** The pieces of a lot (for the lot draft screen and the packing slip). */
export async function lotPieces(db: SupabaseClient, userId: string, lotIds: string[]): Promise<Record<string, LotPieceView[]>> {
  if (!lotIds.length) return {};
  const { data } = await db.from("drafts").select("id, title, custom_sku, bin_location, thumbnail_url, photo_urls, suggested_price, lot_parent_id").eq("user_id", userId).in("lot_parent_id", lotIds);
  const out: Record<string, LotPieceView[]> = {};
  for (const r of (data ?? []) as Array<Record<string, unknown>>) {
    const k = String(r.lot_parent_id);
    (out[k] ??= []).push({
      id: String(r.id),
      title: (r.title as string | null) ?? null,
      sku: (r.custom_sku as string | null) ?? null,
      bin: (r.bin_location as string | null) ?? null,
      thumbnail: (r.thumbnail_url as string | null) ?? (Array.isArray(r.photo_urls) ? ((r.photo_urls[0] as string | undefined) ?? null) : null),
      price: r.suggested_price == null ? null : Number(r.suggested_price),
    });
  }
  return out;
}

export interface LotIdea { key: string; label: string; items: Array<{ id: string; title: string | null; price: number | null; thumbnail: string | null; sku: string | null }> }

/** Lot ideas across all unlisted single drafts (Drafts screen). */
export async function lotIdeas(db: SupabaseClient, userId: string, under: number): Promise<LotIdea[]> {
  if (under <= 0) return [];
  const { data, error } = await selectAllRows<Record<string, unknown>>(() =>
    db.from("drafts").select("id, title, item_type, size, suggested_price, thumbnail_url, photo_urls, custom_sku, lot_items")
      .eq("user_id", userId).is("ebay_listing_id", null).is("lot_parent_id", null)
      .gt("suggested_price", 0).lt("suggested_price", under).order("created_at", { ascending: false }),
  );
  if (error) return [];
  const items = (data ?? [])
    .filter((r) => parseLotItems(r.lot_items).length === 0)
    .map((r) => ({
      id: String(r.id),
      title: (r.title as string | null) ?? null,
      price: r.suggested_price == null ? null : Number(r.suggested_price),
      itemType: (r.item_type as string | null) ?? null,
      size: (r.size as string | null) ?? null,
      thumbnail: (r.thumbnail_url as string | null) ?? (Array.isArray(r.photo_urls) ? ((r.photo_urls[0] as string | undefined) ?? null) : null),
      sku: (r.custom_sku as string | null) ?? null,
    }));
  return suggestLots(items, under).map((g) => ({
    key: g.map((x) => x.id).join(","),
    label: `${g.length} ${g[0].itemType ?? "items"}, size ${g[0].size}`,
    items: g.map(({ id, title, price, thumbnail, sku }) => ({ id, title, price, thumbnail, sku })),
  }));
}

/** Round 5 #9: lot ideas for old cheap items still live on eBay (Inventory → Live). */
export async function liveLotIdeasFor(db: SupabaseClient, userId: string, under: number, now = Date.now()): Promise<LotIdea[]> {
  if (under <= 0) return [];
  const { data, error } = await selectAllRows<Record<string, unknown>>(() =>
    db.from("drafts").select("id, title, item_type, size, suggested_price, thumbnail_url, photo_urls, custom_sku, lot_items, ebay_listed_at")
      .eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null).is("lot_parent_id", null)
      .gt("suggested_price", 0).lt("suggested_price", under).order("ebay_listed_at", { ascending: true }),
  );
  if (error) return [];
  const items = (data ?? [])
    .filter((r) => parseLotItems(r.lot_items).length === 0)
    .map((r) => ({
      id: String(r.id),
      title: (r.title as string | null) ?? null,
      price: r.suggested_price == null ? null : Number(r.suggested_price),
      itemType: (r.item_type as string | null) ?? null,
      size: (r.size as string | null) ?? null,
      listedAt: (r.ebay_listed_at as string | null) ?? null,
      thumbnail: (r.thumbnail_url as string | null) ?? (Array.isArray(r.photo_urls) ? ((r.photo_urls[0] as string | undefined) ?? null) : null),
      sku: (r.custom_sku as string | null) ?? null,
    }));
  return liveLotIdeas(items, under, now).map((g) => ({
    key: g.map((x) => x.id).join(","),
    label: `${g.length} ${g[0].itemType ?? "items"}, size ${g[0].size}`,
    items: g.map(({ id, title, price, thumbnail, sku }) => ({ id, title, price, thumbnail, sku })),
  }));
}
