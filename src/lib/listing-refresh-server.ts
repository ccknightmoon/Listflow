// Server side of "Refresh listing" (listing-refresh.ts has the pure parts).
//
// planRefresh: re-runs the current pipeline on a live item WITHOUT changing
// anything — one cheap photo read (print + tape, only when useful), the
// category's specifics refill, size mapping and description build exactly as
// Update on eBay would send them, the shipping preset, condition text, store
// shelf, a category check, and the pricing coach — and returns a per-field
// plan for the preview.
//
// applyRefresh: sends ONLY what the seller ticked with ReviseFixedPriceItem
// (same item number, watchers, sales history). Quantity and policies are
// never sent; price only when ticked. Refuses if the listing changed on eBay
// since the preview (unless confirmed), one update per item at a time, and a
// retry that would change nothing doesn't call eBay again.
import type { SupabaseClient } from "@supabase/supabase-js";
import { openAIPost } from "@/lib/openai-request";
import { visionModel } from "@/lib/ai-models";
import { checkAndConsumeAiUsage } from "@/lib/ai-usage";
import { resolveImagesForOpenAI, ebayPhotoUrls } from "@/lib/private-photos-server";
import { parsePrivatePhotoRef } from "@/lib/private-photos";
import { loadDescriptionSettings } from "@/lib/description-settings-server";
import { getLiveItem, isEndedStatus, liveItemHash, type LiveItem } from "@/lib/ebay-item";
import { markSynced } from "@/lib/ebay-item-import";
import { buildItemForDraft, keepCustomSpecifics, tradingItemCall, type DraftRow } from "@/lib/trading-publish";
import { describeTradingErrors, isBestOfferError, isCategoryError, isPackageError, type TradingResult } from "@/lib/trading-listing";
import { getSafeFallbackCategory } from "@/lib/ebay-inventory";
import { fetchAspectDefs } from "@/lib/ebay-aspects";
import { effectiveMode, isSizeAspect, mapSizeForDef } from "@/lib/size-mapping";
import { chooseCategory } from "@/lib/ebay-category";
import { refillForCategory } from "@/lib/listing-enrich";
import { classifyGarment, categoryFits, measurementKeysFor } from "@/lib/garment";
import { conditionNote, measurementsFromDescription, sanitizeStoredSpecifics, type Aspects, type Measurement } from "@/lib/item-specifics";
import { readTapeMeasurements } from "@/lib/tape-measurements";
import { packageOverrideFor, presetsFromRow } from "@/lib/shipping-presets";
import { fetchStoreCategories } from "@/lib/ebay-store-categories";
import { matchStoreCategoryByKind, matchStoreCategoryByKeyword, storeCategoryConflict } from "@/lib/store-category-match";
import { coachFlags } from "@/lib/pricing-coach";
import { loadOwnSales, type OwnSaleX } from "@/lib/own-sales-server";
import { createTtlDedupeCache } from "@/lib/ttl-cache";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { defaultFillDeps, fillEbayCopies } from "@/lib/ebay-photo-fill";
import {
  OFF_BY_DEFAULT, REFRESH_READ_PROMPT, REFRESH_TAG_PROMPT, checkChanges, fixNeeds, parseTagRead, composeDraft, draftPatch, fillMeasurements, isEbayRateLimit, isImported,
  looksPrinted, measurementText, nothingToSend, packageText, parsePrintRead, refreshListing, refreshReadImages, reviseFields,
  sameHtml, specificsDiff, type ChangeKey, type PlanChange, type PrintRead, type RefreshChanges, type RefreshPlan,
} from "@/lib/listing-refresh";

export interface RefreshCtx {
  supabase: SupabaseClient;
  userId: string;
  connection: EbayConnectionContext;
  apiKey: string | null;
}

type Row = DraftRow & Record<string, unknown>;

/** "Live item" checks shared by plan and apply. */
async function readLive(draft: Row): Promise<{ live: LiveItem } | { error: string; ended?: boolean }> {
  const id = String(draft.ebay_listing_id ?? "");
  if (!id) return { error: "This item isn't live on eBay." };
  if (draft.sold_at) return { error: "This item has sold." };
  const live = await getLiveItem(id).catch((e: Error) => ({ error: e.message }));
  if ("error" in live) return { error: `Couldn't read the listing from eBay: ${live.error}` };
  if (isEndedStatus(live.status)) return { error: `This listing is no longer active on eBay (${live.status}).`, ended: true };
  if (live.inventoryModel) return { error: "This listing was made with eBay's older listing tool, which can't be updated in place. Use Update on eBay in the editor instead." };
  return { live };
}

// ------------------------------------------------------------------ AI read --

/** One cheap vision call: the print (title/summary) and, when missing, tape measurements. */
export async function refreshRead(ctx: Pick<RefreshCtx, "userId" | "apiKey">, photos: string[], want: { print: boolean; measurements: boolean; tag?: boolean }): Promise<{ raw: Record<string, unknown> | null; used: boolean; note?: string }> {
  if (!want.print && !want.measurements && !want.tag) return { raw: null, used: false };
  if (!ctx.apiKey) return { raw: null, used: false, note: "AI isn't set up, so the photos weren't re-read." };
  // The tag is usually a close-up near the end: read the later photos sharper too.
  const imgs = refreshReadImages(photos, want.measurements || !!want.tag);
  if (!imgs.length) return { raw: null, used: false };
  const usage = await checkAndConsumeAiUsage(ctx.userId, 1);
  if (!usage.allowed) return { raw: null, used: false, note: usage.message };
  try {
    const resolved = await resolveImagesForOpenAI(imgs, ctx.userId);
    const content = [
      { type: "text", text: want.tag ? REFRESH_READ_PROMPT + REFRESH_TAG_PROMPT : REFRESH_READ_PROMPT },
      ...resolved.filter((i) => i.url).flatMap((i, n) => [{ type: "text", text: `Photo ${n}:` }, { type: "image_url", image_url: { url: i.url, detail: i.detail } }]),
    ];
    const res = (await openAIPost(ctx.apiKey, {
      model: visionModel(),
      max_tokens: 700,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content }],
    })) as { choices?: { message?: { content?: string } }[] };
    return { raw: JSON.parse(res.choices?.[0]?.message?.content ?? "{}") as Record<string, unknown>, used: true };
  } catch {
    return { raw: null, used: true, note: "The photo read didn't answer; the title and summary use what's saved." };
  }
}

// Own sales for the pricing coach, once per seller for a few minutes (bulk previews).
const salesCache = createTtlDedupeCache<OwnSaleX[] | null>();
async function ownSales(ctx: RefreshCtx): Promise<OwnSaleX[]> {
  const v = await salesCache.get(ctx.userId, 5 * 60_000, async () => {
    try {
      return (await loadOwnSales(ctx.supabase, ctx.userId, ctx.connection, { includeOlder: true })).sales;
    } catch {
      return null;
    }
  }, (x) => x !== null);
  return v ?? [];
}

const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

function categoryIdFor(draft: Row, live: LiveItem | null): string {
  const stored = sanitizeStoredSpecifics(draft.item_specifics);
  return stored?.categoryId ?? live?.categoryId ?? getSafeFallbackCategory(String(draft.title ?? ""));
}

// ------------------------------------------------------------------ plan --

export async function planRefresh(ctx: RefreshCtx, draft: Row): Promise<RefreshPlan | { error: string; ended?: boolean }> {
  const lv = await readLive(draft);
  if ("error" in lv) return lv;
  const live = lv.live;
  const notes: string[] = [];
  let aiUsed = 0;
  const { storeFooter, descPrefs } = await loadDescriptionSettings(ctx.supabase, ctx.userId);
  const stored = sanitizeStoredSpecifics(draft.item_specifics);
  const kind = classifyGarment(draft.item_type as string | null, draft.title);
  const measNow: Measurement[] = stored?.measurements?.length ? stored.measurements : measurementsFromDescription(draft.description as string | null);
  const allowed = measurementKeysFor(kind);
  const photos = (Array.isArray(draft.photo_urls) ? draft.photo_urls : []) as string[];

  // 1. Photo read (print + missing measurements).
  const needs = fixNeeds(draft);
  const read = await refreshRead(ctx, photos, { print: looksPrinted(draft), measurements: allowed.size > 0 && measNow.length === 0, tag: needs.brand || needs.size });
  if (read.used) aiUsed++;
  if (read.note) notes.push(read.note);
  const print: PrintRead | null = read.raw ? parsePrintRead(read.raw) : null;
  const tape = read.raw ? readTapeMeasurements(read.raw, allowed) : null;

  // 1b. Brand / size from the tag (only what's missing; a size must fit eBay's list).
  const tagRead = read.raw ? parseTagRead(read.raw) : {};
  let brandSize: RefreshChanges["brandSize"];
  {
    const bs: { brand?: string; size?: string } = {};
    if (needs.brand && tagRead.brand) bs.brand = tagRead.brand;
    if (needs.size && tagRead.size) {
      const defs = await fetchAspectDefs(categoryIdFor(draft, live)).catch(() => []);
      const def = defs.find((d) => isSizeAspect(d.name));
      const strict = !!def && effectiveMode(def) === "SELECTION_ONLY";
      if (!strict || mapSizeForDef(tagRead.size, def!, { brand: bs.brand ?? (draft.brand as string | null) })) bs.size = tagRead.size;
      else notes.push(`The tag says size “${tagRead.size}”, which doesn't match eBay's size list for this category, so size was left for you to pick.`);
    }
    if (bs.brand || bs.size) brandSize = bs;
    else if ((needs.brand || needs.size) && read.used) notes.push(`No readable ${needs.brand && needs.size ? "brand or size" : needs.brand ? "brand" : "size"} tag in the photos. Add a tag photo, or set it in the editor (Unbranded is fine when there's no brand).`);
  }

  // 2. Title + description text (current rules).
  const text = refreshListing(draft, print);
  notes.push(...text.notes);

  // 3. Category check (flag only; never auto-changed).
  const categoryId = categoryIdFor(draft, live);
  const categoryPath = stored?.categoryPath ?? live.categoryName ?? null;
  let category: RefreshChanges["category"];
  if (stored?.categoryPath && !categoryFits(kind, stored.categoryPath).ok) {
    const pick = await chooseCategory({ title: text.title, itemType: draft.item_type as string | null, brand: draft.brand as string | null }).catch(() => null);
    if (pick?.categoryId && pick.categoryId !== categoryId) category = { id: pick.categoryId, path: pick.categoryPath ?? "" };
  }

  // 4. Specifics for the category (text-only fill of missing/recommended ones).
  let refillKey: string | null = null;
  if (ctx.apiKey) {
    const u = await checkAndConsumeAiUsage(ctx.userId, 1);
    if (u.allowed) { refillKey = ctx.apiKey; aiUsed++; }
  }
  const refill = await refillForCategory(refillKey, {
    categoryId: category?.id ?? categoryId, categoryPath: category?.path ?? categoryPath, title: text.title,
    itemType: (draft.item_type as string | null) ?? null, aspects: stored?.aspects ?? {},
  }).catch(() => null);
  const specifics: Aspects = refill?.itemSpecifics ?? stored?.aspects ?? {};

  // 5. Measurements (fill only missing, only confident).
  const measAfter = tape ? fillMeasurements(measNow, tape.measurements) : measNow;

  // 6. Package from the shipping preset when the item has none.
  let pkg: RefreshChanges["package"];
  if (!draft.package_override) {
    const { data } = await ctx.supabase.from("app_settings").select("shipping_presets").eq("user_id", ctx.userId).maybeSingle();
    const p = packageOverrideFor({ itemType: draft.item_type as string | null, suggestedTitle: text.title }, presetsFromRow((data as { shipping_presets?: unknown } | null)?.shipping_presets));
    if (p?.weightOz) pkg = p;
  }

  // 7. Store shelf.
  let storeCategory: RefreshChanges["storeCategory"];
  const cats = await fetchStoreCategories().catch(() => []);
  if (cats.length) {
    const curId = (draft.store_category_id as string | null) ?? live.storeCategoryId;
    const cur = cats.find((c) => c.id === curId) ?? null;
    const item = { title: text.title, itemType: draft.item_type as string | null, brand: draft.brand as string | null };
    if (!cur || storeCategoryConflict(item, cur)) {
      const best = matchStoreCategoryByKind(item, cats) ?? matchStoreCategoryByKeyword(item, cats);
      if (best && best.id !== curId) storeCategory = { id: best.id, name: best.path || best.name };
    }
  }

  // 8. Pricing coach (shown, never pre-ticked).
  let price: number | undefined;
  let priceNote: string | undefined;
  const curPrice = num(draft.suggested_price) ?? live.price ?? 0;
  if (curPrice > 0) {
    const flags = coachFlags([{
      listingId: String(draft.ebay_listing_id), draftId: String(draft.id), title: text.title, price: curPrice,
      brand: (draft.brand as string) ?? null, itemType: (draft.item_type as string) ?? null, size: (draft.size as string) ?? null,
      floor: num(draft.best_offer_floor), cost: num(draft.cost_basis), listedAt: (draft.ebay_listed_at as string) ?? null,
    }], await ownSales(ctx));
    if (flags[0] && flags[0].suggested < curPrice) { price = flags[0].suggested; priceNote = flags[0].reason; }
  }

  // 9. Build what eBay would get with every default-ticked change.
  const proposal: RefreshChanges = {
    title: text.title,
    ...(brandSize ? { brandSize } : {}),
    description: text.description,
    specifics,
    ...(measAfter.length > measNow.length ? { measurements: measAfter } : {}),
    ...(pkg ? { package: pkg } : {}),
    condition: true,
    ...(storeCategory ? { storeCategory } : {}),
    ...(category ? { category } : {}),
    ...(price !== undefined ? { price } : {}),
  };
  const defaults: RefreshChanges = { ...proposal, category: undefined, price: undefined };
  const composed = composeDraft(draft, defaults) as Row;
  const built = await buildItemForDraft(composed, { categoryId, sku: String(draft.custom_sku ?? ""), storeFooter, descPrefs });
  const sentAspects = keepCustomSpecifics(built.item.aspects ?? {}, specifics, live.specifics);
  const changes: PlanChange[] = [];
  const add = (c: Omit<PlanChange, "defaultOn">) => changes.push({ ...c, defaultOn: !OFF_BY_DEFAULT.has(c.key) });

  if (built.item.title !== live.title) add({ key: "title", label: "Title", short: "title", before: live.title, after: built.item.title });
  if (brandSize) {
    const parts: string[] = [];
    if (brandSize.brand) parts.push(`Brand: ${brandSize.brand}`);
    if (brandSize.size) parts.push(`Size: ${built.item.aspects?.["Size"]?.[0] ?? brandSize.size}${built.item.aspects?.["Size"]?.[0] && built.item.aspects["Size"][0] !== brandSize.size ? ` (tag says ${brandSize.size})` : ""}`);
    const before = [brandSize.brand ? `Brand: ${(draft.brand as string) || "blank"}` : "", brandSize.size ? `Size: ${(draft.size as string) || "blank"}` : ""].filter(Boolean).join(" · ");
    add({ key: "brandSize", label: "Brand & size (read from the tag)", short: brandSize.brand && brandSize.size ? "brand + size" : brandSize.brand ? "brand" : "size", before, after: parts.join(" · "), note: "Buyers filter by brand and size, so this helps the item show up. Check it against the tag photo." });
  }
  if (!sameHtml(built.item.descriptionHtml, live.descriptionHtml)) add({
    key: "description", label: "Description", short: "description", before: "Current eBay description",
    after: isImported({ imported_from_ebay_at: (draft.imported_from_ebay_at as string | null) ?? null }) ? "Your eBay description, with the store intro on top (added once)" : "Concise: store intro on top, one factual summary, no repeated title, no SKU",
  });
  const sd = specificsDiff(live.specifics, sentAspects);
  if (sd.length) add({ key: "specifics", label: "Item specifics", short: `${sd.length} specific${sd.length === 1 ? "" : "s"}`, before: `${Object.keys(live.specifics).length} on eBay`, after: `${Object.keys(sentAspects).length} after`, detail: sd });
  if (proposal.measurements) {
    const added = proposal.measurements.filter((m) => !measNow.some((x) => x.key === m.key));
    add({ key: "measurements", label: "Measurements (from the tape photos)", short: "measurements", before: measNow.length ? measNow.map(measurementText).join(", ") : "None", after: proposal.measurements.map(measurementText).join(", "), detail: added.map((m) => `+ ${measurementText(m)}`) });
  }
  if (pkg) add({ key: "package", label: "Shipping weight & package", short: "weight", before: packageText(null), after: `${packageText(pkg)} (your preset)` });
  const cond = conditionNote(draft.condition as string | null, draft.flaws as string | null);
  if (cond && live.conditionId && live.conditionId >= 2000 && (live.conditionDescription ?? "").trim() !== cond.trim()) {
    add({ key: "condition", label: "Condition text", short: "condition text", before: live.conditionDescription || "None", after: cond });
  }
  if (storeCategory) {
    const curName = (draft.store_category_name as string | null) ?? cats.find((c) => c.id === live.storeCategoryId)?.name ?? "None";
    add({ key: "storeCategory", label: "Store category", short: "store category", before: curName, after: storeCategory.name });
  }
  if (category) add({ key: "category", label: "eBay category", short: "category", before: stored?.categoryPath ?? categoryId, after: category.path || category.id, note: "Suggested because the current category doesn't fit this kind of item. eBay may refuse a category change on a listing with sales; if so the rest still updates." });
  if (price !== undefined) add({ key: "price", label: "Price (pricing coach)", short: "price", before: `$${curPrice.toFixed(2)}`, after: `$${price.toFixed(2)}`, note: priceNote });

  // Only keep proposal values that have a change row (condition is a flag).
  const keys = new Set<ChangeKey>(changes.map((c) => c.key));
  const finalProposal: RefreshChanges = {};
  for (const k of keys) if (proposal[k] !== undefined) (finalProposal as Record<string, unknown>)[k] = proposal[k];
  // The description depends on the title/specifics/measurements: send it with them.
  if (keys.has("description")) finalProposal.description = text.description;

  return {
    draftId: String(draft.id),
    listingId: String(draft.ebay_listing_id),
    sku: (draft.custom_sku as string | null) ?? null,
    imported: isImported({ imported_from_ebay_at: (draft.imported_from_ebay_at as string | null) ?? null }),
    baseHash: liveItemHash(live),
    changes,
    proposal: finalProposal,
    beforeHtml: live.descriptionHtml,
    afterHtml: built.item.descriptionHtml,
    photoUrls: photos,
    notes,
    aiUsed,
  };
}

// ------------------------------------------------------------------ apply --

const inFlight = new Set<string>();

export type ApplyResult =
  | { ok: true; unchanged?: boolean; applied: ChangeKey[]; skipped?: string[]; warning?: string; hash?: string }
  | { ok: false; status: number; error: string; conflict?: boolean; busy?: boolean; rateLimited?: boolean; retryAfterMs?: number; ended?: boolean };

export async function applyRefresh(
  ctx: RefreshCtx,
  draft: Row,
  body: { changes?: unknown; baseHash?: unknown; force?: unknown },
  call: (c: "ReviseFixedPriceItem", item: Parameters<typeof tradingItemCall>[1]) => Promise<TradingResult> = tradingItemCall,
): Promise<ApplyResult> {
  const isOwnPhoto = (u: string) => {
    const p = parsePrivatePhotoRef(u);
    if (p) return p.userId === ctx.userId;
    return new RegExp(`^https://[a-z0-9]+\\.supabase\\.co/storage/v1/object/public/photos/${ctx.userId}/`).test(u);
  };
  const checked = checkChanges(body.changes, { userId: ctx.userId, currentPhotos: (draft.photo_urls as string[] | null) ?? [], floor: num(draft.best_offer_floor), isOwnPhoto });
  if (!checked.ok) return { ok: false, status: 400, error: checked.error };
  const key = `${ctx.userId}:${draft.id}`;
  if (inFlight.has(key)) return { ok: false, status: 409, busy: true, error: "This item is already being updated." };
  inFlight.add(key);
  try {
    const lv = await readLive(draft);
    if ("error" in lv) return { ok: false, status: 400, error: lv.error, ended: lv.ended };
    const live = lv.live;
    const base = typeof body.baseHash === "string" && /^[0-9a-f]{32}$/.test(body.baseHash) ? body.baseHash : null;
    if (base && body.force !== true && base !== liveItemHash(live)) {
      return { ok: false, status: 200, conflict: true, error: "This listing was changed on eBay after the preview. Refresh the preview to see eBay's current version." };
    }
    let c = checked.changes;
    const { storeFooter, descPrefs } = await loadDescriptionSettings(ctx.supabase, ctx.userId);
    const composed = composeDraft(draft, c) as Row;
    // eBay needs readable photo links (private photos → signed URLs, in memory only).
    if (c.photos) {
      // All eBay-hosted when we can (error 20004 when the eBay app edits it later).
      const fill = defaultFillDeps(ctx.userId);
      if (fill) await fillEbayCopies(c.photos.urls, ctx.userId, fill).catch(() => null);
    }
    const forBuild = c.photos ? { ...composed, photo_urls: await ebayPhotoUrls(c.photos.urls, ctx.userId) } : composed;
    const categoryId = c.category?.id ?? categoryIdFor(draft, live);
    const built = await buildItemForDraft(forBuild as Row, { categoryId, sku: String(draft.custom_sku ?? ""), storeFooter, descPrefs });
    const newStored = sanitizeStoredSpecifics(composed.item_specifics)?.aspects;
    const parts = {
      title: built.item.title,
      descriptionHtml: built.item.descriptionHtml,
      aspects: keepCustomSpecifics(built.item.aspects ?? {}, newStored, live.specifics),
      conditionDescription: built.item.conditionDescription ?? null,
      package: built.item.package ?? null,
      pictureUrls: built.item.pictureUrls ?? [],
      bestOffer: built.item.bestOffer,
    };
    let fields = reviseFields(c, parts, live);
    const skipped: string[] = [];
    if (!nothingToSend(fields, live)) {
      const send = (f: typeof fields) => call("ReviseFixedPriceItem", { itemId: String(draft.ebay_listing_id), ...f });
      let r = await send(fields);
      if (!r.ok && isEbayRateLimit(r.errors)) return { ok: false, status: 429, rateLimited: true, retryAfterMs: 60_000, error: "eBay asked us to slow down. Waiting a minute before trying again." };
      if (!r.ok && fields.package && isPackageError(r)) { fields = { ...fields, package: { ...fields.package, packageType: undefined } }; r = await send(fields); }
      if (!r.ok && fields.bestOffer && isBestOfferError(r)) { fields = { ...fields, bestOffer: undefined }; r = await send(fields); }
      if (!r.ok && fields.categoryId && isCategoryError(r)) {
        fields = { ...fields, categoryId: undefined };
        c = { ...c, category: undefined };
        skipped.push("eBay didn't allow a category change on this listing; everything else was updated.");
        r = await send(fields);
      }
      if (!r.ok) {
        if (isEbayRateLimit(r.errors)) return { ok: false, status: 429, rateLimited: true, retryAfterMs: 60_000, error: "eBay asked us to slow down. Waiting a minute before trying again." };
        return { ok: false, status: 400, error: describeTradingErrors(r, "eBay rejected the update") };
      }
    }
    invalidateListingsAround(ctx.userId);
    // Save what was sent (user-scoped). eBay already has it, so a failed save is a warning, not a failure.
    const patch = draftPatch(composeDraft(draft, c) as Record<string, unknown>, c);
    let warning: string | undefined;
    if (Object.keys(patch).length) {
      const { error } = await ctx.supabase.from("drafts").update(patch).eq("id", String(draft.id)).eq("user_id", ctx.userId);
      if (error) warning = "eBay is updated, but Listflow couldn't save its copy. Run Refresh listing again to sync it.";
    }
    let hash: string | undefined;
    const after = await getLiveItem(String(draft.ebay_listing_id)).catch(() => null);
    if (after && !("error" in after)) { hash = liveItemHash(after); await markSynced(ctx.supabase, ctx.userId, String(draft.id), hash, after); }
    const applied = (Object.keys(c) as ChangeKey[]).filter((k) => c[k] !== undefined);
    return { ok: true, ...(nothingToSend(reviseFields(c, parts, live), live) ? { unchanged: true } : {}), applied, ...(skipped.length ? { skipped } : {}), ...(warning ? { warning } : {}), ...(hash ? { hash } : {}) };
  } finally {
    inFlight.delete(key);
  }
}
