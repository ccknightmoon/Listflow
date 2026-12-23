import { uuidList } from "@/lib/input-validation";
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { draftBodyError, draftRowFromBody, withoutMissingColumn } from "@/lib/draft-row";
import { getListingReadiness } from "@/lib/listing-readiness";
import { draftPhotosMixed } from "@/lib/item-specifics";
import { trashDrafts } from "@/lib/draft-trash";
import { skuTakenMessage } from "@/lib/sku-holder";
import { freeSkuFromCopy } from "@/lib/sku-clash-server";
import { parseSaveId, sameSavedItem } from "@/lib/draft-save-id";
import { serviceDb } from "@/lib/jobs/supabase-store";

// isHeavy/shippingCost mirror the same fields POST /api/ebay/list already
// accepts at listing time -- persisting them here too means a heavy item
// saved as a draft (not listed immediately) keeps its shipping flag instead
// of silently losing it (previously the flag only ever reached the DB via
// drafts/[id]'s own localStorage cache, which a draft saved from
// new-listing/batch-upload never touched at all).
const DRAFTS_SELECT_COLUMNS =
  "id, title, suggested_price, sell_odds, condition, thumbnail_url, photo_urls, created_at, updated_at, ebay_listing_id, is_heavy, shipping_cost, shipping_mode, custom_sku, brand, description, authenticity_checked, item_type, size, lot_items, item_specifics";

const SORT_KEYS = new Set(["newest", "oldest", "edited", "price-desc", "price-asc"]);
const FILTER_KEYS = new Set(["all", "ready", "needs-photo", "needs-price"]);
const DEFAULT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;

function draftsQueryError(error: { code?: string; message: string }) {
  if (error.code === "23505" && error.message.toLowerCase().includes("custom_sku")) {
    return NextResponse.json({ error: "That SKU is already used by another draft. Choose a different SKU." }, { status: 409 });
  }
  return NextResponse.json({ error: error.message }, { status: 500 });
}

export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;

  const url = new URL(req.url);
  const search = (url.searchParams.get("search") ?? "").trim();
  const rawSort = url.searchParams.get("sort") ?? "newest";
  const sort = SORT_KEYS.has(rawSort) ? rawSort : "newest";
  const rawFilter = url.searchParams.get("filter") ?? "all";
  const filter = FILTER_KEYS.has(rawFilter) ? rawFilter : "all";
  const page = Math.max(1, Math.trunc(Number(url.searchParams.get("page"))) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(Number(url.searchParams.get("pageSize"))) || DEFAULT_PAGE_SIZE)
  );

  // Only ever returns drafts that haven't been listed yet -- the drafts
  // screen has always dropped listed items after fetching everything (see
  // drafts/page.tsx's old client-side `!d.ebay_listing_id` filter);
  // pushing that same exclusion into the query itself is the same pattern
  // dashboard/stats/route.ts already uses for its own "unlisted" count.
  let query = auth.supabase
    .from("drafts")
    .select(DRAFTS_SELECT_COLUMNS, { count: "exact" })
    .is("ebay_listing_id", null)
    // Pieces of a lot are sold by the lot (src/lib/lots.ts).
    .is("lot_parent_id", null);

  if (search) {
    query = query.ilike("title", `%${search}%`);
  }
  if (filter === "needs-price") {
    query = query.is("suggested_price", null);
  }
  // "needs-photo" is a true DB filter now (photo_urls is text[] --
  // confirmed against the live schema): null or the empty array literal
  // covers every draft with zero photos, same as the old
  // (d.photo_urls?.length ?? 0) === 0 in-memory check. This moves
  // "needs-photo" onto the same range()-paginated path as "all"/
  // "needs-price" below instead of loading every unlisted draft into
  // memory to filter it in JS.
  if (filter === "needs-photo") {
    query = query.or("photo_urls.is.null,photo_urls.eq.{}");
  }
  // "ready" still needs the full getListingReadiness() check below (its
  // >24-photo blocker isn't expressible as a plain column filter), but
  // title/price/condition each being set is a hard requirement for
  // "ready" and IS expressible here -- pushing these down first shrinks
  // what actually has to be loaded into memory and filtered in JS to
  // roughly just the drafts that are plausibly ready, instead of every
  // unlisted draft regardless of how incomplete it is.
  if (filter === "ready") {
    query = query
      .not("title", "is", null)
      .neq("title", "")
      .not("suggested_price", "is", null)
      .gt("suggested_price", 0)
      .not("condition", "is", null)
      .neq("condition", "");
  }

  // Order is always total: drafts saved in the same batch share a
  // created_at to the millisecond, and without a tiebreaker Postgres may
  // return them in a different order per page/refresh (items "jumping").
  // Default "newest": most recently saved first. "edited": last changed first.
  const sortColumn =
    sort === "price-desc" || sort === "price-asc" ? "suggested_price" : sort === "edited" ? "updated_at" : "created_at";
  const ascending = sort === "oldest" || sort === "price-asc";
  query = query.order(sortColumn, { ascending, nullsFirst: false });
  if (sortColumn !== "created_at") query = query.order("created_at", { ascending: false });
  query = query.order("id", { ascending });

  // "needs-photo" and "ready" each combine several columns (photo count,
  // title, price, condition, shipping mode) in ways a single Postgrest
  // column filter can't express. Rather than guess at raw SQL against a
  // column whose exact array type isn't pinned down here, this reuses the
  // exact readiness/photo-count logic drafts/page.tsx used to run
  // client-side -- just moved server-side, still scoped by the same search
  // text and unlisted-only condition above, so results are byte-for-byte
  // the same as before this change. Only "all" and "needs-price" get true
  // range()-based DB pagination; these two paginate in memory after
  // filtering, which still avoids sending the unused description/
  // item-attribute columns the old full-row select used to.
  // Only "ready" still needs an in-memory pass -- the >24-photo blocker
  // and the 80-char title-length blocker aren't expressible as plain
  // column filters, and getListingReadiness() is the single source of
  // truth for what "ready" means everywhere else in the app (the Drafts
  // list UI, drafts/[id]). The DB-level pre-filter above already
  // narrowed this to drafts that have a title/price/condition set, so
  // this only loads the plausibly-ready subset, not every unlisted
  // draft.
  if (filter === "ready") {
    const { data, error } = await query;
    if (error) return draftsQueryError(error);
    const rows = data ?? [];
    const matching = rows.filter((d) =>
      getListingReadiness({
        photoCount: d.photo_urls?.length ?? (d.thumbnail_url ? 1 : 0),
        title: d.title,
        price: d.suggested_price,
        condition: d.condition,
        shippingMode: "calculated", // calculated-only since Nov 15, 2026
        brand: d.brand ?? null,
        description: d.description ?? null,
        authenticityChecked: d.authenticity_checked === true,
        mixedPhotos: draftPhotosMixed((d as { item_specifics?: unknown }).item_specifics),
      }).ready
    );
    const total = matching.length;
    const start = (page - 1) * pageSize;
    return NextResponse.json({
      drafts: matching.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  }

  const start = (page - 1) * pageSize;
  const { data, error, count } = await query.range(start, start + pageSize - 1);
  if (error) return draftsQueryError(error);

  const total = count ?? data?.length ?? 0;
  return NextResponse.json({
    drafts: data,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;

  let body: { ids?: string[] };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const ids = uuidList(body.ids);
  if (!ids) {
    return NextResponse.json({ error: "ids must be a list of 1–500 draft IDs." }, { status: 400 });
  }

  // Recycle bin: the drafts leave every list now and are purged for good
  // (row + photos) after 7 days unless restored. Without migration 037 this
  // is the old permanent delete. Answers with the ids really removed.
  try {
    const r = await trashDrafts(auth.supabase, process.env.SUPABASE_SERVICE_ROLE_KEY ? serviceDb() : auth.supabase, auth.user.id, ids, process.env.NEXT_PUBLIC_SUPABASE_URL!);
    return NextResponse.json({ deleted: r.trashed, notFound: r.notFound, deletedCount: r.trashed.length, mode: r.mode, purgeAfter: r.purgeAfter }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;

  let body;

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const invalid = draftBodyError(body);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  let row: Record<string, unknown> = draftRowFromBody(auth.user.id, body);
  // The batch page names the draft itself, so a save whose answer got lost
  // and is sent again never makes a second draft (src/lib/draft-save-id.ts).
  const saveId = parseSaveId((body as { saveId?: unknown }).saveId);
  if (saveId) row.id = saveId;
  let { data, error } = await auth.supabase.from("drafts").insert([row]).select();
  if (error?.code === "23505" && saveId) {
    const { data: mine } = await auth.supabase.from("drafts").select("*").eq("id", saveId).eq("user_id", auth.user.id).maybeSingle();
    if (mine && sameSavedItem(mine.photo_urls as string[] | null, row.photo_urls as string[] | null)) {
      return NextResponse.json({ draft: mine, alreadySaved: true });
    }
    // The id is taken by something else (a photo that moved items): let the database pick one.
    if (!error.message.toLowerCase().includes("custom_sku")) {
      delete row.id;
      ({ data, error } = await auth.supabase.from("drafts").insert([row]).select());
    }
  }
  // Before migrations 027/035 are applied (item_specifics, best_offer_floor)
  // save everything else rather than failing the whole draft.
  for (let tries = 0; error && tries < 5; tries++) {
    const rest = withoutMissingColumn(row, error);
    if (!rest) break;
    row = rest;
    ({ data, error } = await auth.supabase.from("drafts").insert([row]).select());
  }

  // SKU already on an older unlisted copy of this same item (same photos,
  // Dec 20): take it off that copy and save again.
  const sku = typeof row.custom_sku === "string" ? row.custom_sku : null;
  if (error && sku && error.code === "23505" && error.message.toLowerCase().includes("custom_sku")) {
    const clash = await freeSkuFromCopy(auth.supabase, auth.user.id, sku, { title: (row.title as string | null) ?? null, photo_hash: (row.photo_hash as string | null) ?? null });
    if (clash.freedCopy) ({ data, error } = await auth.supabase.from("drafts").insert([row]).select());
    if (error && clash.holder) {
      return NextResponse.json({ error: skuTakenMessage(sku, clash.holder), skuHolder: clash.holder }, { status: 409 });
    }
  }
  // A repeated SKU used to come back as the raw database error.
  if (error) return draftsQueryError(error);

  return NextResponse.json({ draft: data?.[0] });
}
