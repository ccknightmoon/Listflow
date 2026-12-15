// Advisor round 4, server side (Dec 11, 2026). Three ask-first requests:
// list_drafts, cover_photos, last_chance. Each morning run only PLANS and
// writes a request for the Approvals screen; nothing on eBay changes until
// the seller taps Approve. Approving runs only the picked items, re-checked
// against eBay first (changed = "stale", never sent). Rules: advisor-round4.ts.
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { ebayContext } from "@/lib/ebay-request-context";
import { selectAllRows } from "@/lib/db-pages";
import { logAppEvent } from "@/lib/app-events";
import { createProposal, skippedRecently, type ExecResult } from "@/lib/approvals-server";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { getLiveItem, type LiveItem } from "@/lib/ebay-item";
import { tradingRequest, endItemByListingId, relistItemByListingId, legacyTradingRequest, inventoryRequest } from "@/lib/ebay-inventory";
import { buildTradingItemXml, tradingRequestXml, parseTradingResponse, describeTradingErrors, listingUuid, listingPostalCode, TRADING_COMPAT_LEVEL, type TradingItemInput } from "@/lib/trading-listing";
import { loadSellerProfiles } from "@/lib/trading-publish";
import { buildPackageWeightAndSize } from "@/lib/shipping";
import { declaredPackage } from "@/lib/shipping-presets";
import { saveListingLink } from "@/lib/listing-link";
import { detectStorePlan } from "@/lib/store-plan-server";
import { STORE_PLANS } from "@/lib/listing-fees";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { checkAndConsumeAiUsage } from "@/lib/ai-usage";
import { openAIPost } from "@/lib/openai-request";
import { visionModel } from "@/lib/ai-models";
import { jobStore } from "@/lib/jobs/server";
import { summarizeFulfillmentPolicies, chooseCalculatedPolicy, type RawFulfillmentPolicy } from "@/lib/calculated-policy";
import { inSkuOrder, stampInOrder } from "@/lib/sku-order";
import type { NewJob } from "@/lib/jobs/types";
import {
  planListDrafts, listDraftsLines, COVER_PHOTOS_PER_DAY, COVER_MIN_AGE_DAYS, COVER_PICK_PROMPT, parseCoverPick, reorderPictures, coverLines,
  lastChanceCandidates, lastChanceLines, LAST_CHANCE_AUCTION_DAYS, type DraftCandidate,
} from "@/lib/advisor-round4";

type Claimed = { id: string; ebay_listing_id: string | null; draft_id: string | null; action: Record<string, unknown> };

// ---------- 1. List drafts ----------

/** Drafts the seller skipped in a "List drafts" request in the last 14 days. */
async function skippedDrafts(db: SupabaseClient, userId: string, now: number): Promise<Set<string>> {
  const since = new Date(now - 14 * 86_400_000).toISOString();
  const { data: props } = await db.from("automation_proposals").select("id").eq("user_id", userId).eq("kind", "list_drafts").gte("created_at", since).limit(200);
  const ids = (props ?? []).map((p) => String(p.id));
  if (!ids.length) return new Set();
  const { data } = await db.from("automation_proposal_items").select("draft_id").eq("user_id", userId).in("proposal_id", ids).eq("decision", "skipped").limit(5000);
  return new Set((data ?? []).map((r) => String(r.draft_id)));
}

export async function proposeListDrafts(db: SupabaseClient, userId: string, connection: EbayConnectionContext, now = Date.now()): Promise<string | null> {
  const { data } = await selectAllRows<Record<string, unknown>>(() => db.from("drafts")
    .select("id, title, suggested_price, condition, thumbnail_url, photo_urls, brand, description, authenticity_checked, created_at, updated_at, item_specifics")
    .eq("user_id", userId).is("ebay_listing_id", null).is("lot_parent_id", null).is("sold_at", null).is("ebay_scheduled_for", null), { maxRows: 5000 });
  // Drafts already on their way to eBay (queued/running publish) are left alone.
  const { data: busy } = await db.from("listing_jobs").select("input").eq("user_id", userId).eq("kind", "publish").in("status", ["queued", "running"]).limit(1000);
  const busyIds = new Set((busy ?? []).map((j) => String((j.input as { draftId?: unknown } | null)?.draftId ?? "")));
  const skipped = await skippedDrafts(db, userId, now);
  const drafts = (data as unknown as DraftCandidate[]).filter((d) => !busyIds.has(d.id) && !skipped.has(d.id));
  const plan = planListDrafts(drafts, now);
  let freeLeft: number | null = null;
  try {
    const { data: st } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
    const picked = parseSpeedSettings((st as { speed_settings?: unknown } | null)?.speed_settings ?? null).storePlan;
    const plan2 = (await detectStorePlan(db, userId, connection)) ?? picked;
    if (plan2) {
      const { count } = await db.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null);
      freeLeft = STORE_PLANS[plan2].freePerMonth - (count ?? 0);
    }
  } catch { /* the line just won't say "free" */ }
  const items = plan.ready.map((d) => ({
    listingId: null, draftId: d.id, title: d.title ?? "Untitled",
    action: { price: Number(d.suggested_price) || null },
    reason: null,
  }));
  return createProposal(db, userId, "list_drafts", items, {
    headline: `List ${items.length} ready draft${items.length === 1 ? "" : "s"} on eBay today?`,
    lines: listDraftsLines(plan.ready, plan.held, freeLeft),
    count: items.length,
  }, now);
}

/** Approve = one publish job per draft on the server queue (eBay checks each before it goes live). */
async function execListDrafts(db: SupabaseClient, userId: string, items: Claimed[]): Promise<ExecResult> {
  const out: ExecResult = { done: [], failed: [], stale: [] };
  const ids = items.map((i) => i.draft_id).filter((x): x is string => !!x);
  const { data } = ids.length ? await db.from("drafts").select("id, title, ebay_listing_id, lot_parent_id, sold_at, custom_sku").eq("user_id", userId).in("id", ids) : { data: [] };
  const byId = new Map((data ?? []).map((d) => [String(d.id), d]));
  const batchId = randomUUID();
  const jobs: NewJob[] = [];
  for (const it of items) {
    const d = it.draft_id ? byId.get(it.draft_id) : null;
    if (!d || d.ebay_listing_id || d.lot_parent_id || d.sold_at) { out.stale.push(it.id); continue; }
    jobs.push({ user_id: userId, batch_id: batchId, item_key: String(d.id), kind: "publish" as const, input: { draftId: d.id, title: d.title ?? "" } });
    out.done.push(it.id);
  }
  if (jobs.length) {
    // Lowest SKU first, so the store reads in shelf order (Dec 15).
    const skuOf = (id: unknown) => (byId.get(String(id))?.custom_sku as string | null | undefined) ?? null;
    const ordered = stampInOrder(inSkuOrder(jobs.map((_, i) => i), (i) => skuOf(jobs[i].input.draftId)).map((i) => jobs[i]));
    try { await jobStore().enqueue(ordered); }
    catch (e) { return { done: [], failed: out.done.map((id) => ({ id, error: (e as Error).message })), stale: out.stale }; }
  }
  return out;
}

// ---------- 2. Better first photo ----------

async function aiCoverPick(userId: string, pictures: string[]): Promise<{ index: number; why: string } | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || pictures.length < 2) return null;
  const usage = await checkAndConsumeAiUsage(userId, 1);
  if (!usage.allowed) throw new Error("ai-cap");
  const pics = pictures.slice(0, 12);
  const res = (await openAIPost(apiKey, {
    model: visionModel(),
    max_tokens: 120,
    response_format: { type: "json_object" },
    messages: [{ role: "user", content: [{ type: "text", text: COVER_PICK_PROMPT }, ...pics.map((u) => ({ type: "image_url", image_url: { url: u, detail: "low" } }))] }],
  })) as { choices?: { message?: { content?: string } }[] };
  let raw: unknown = null;
  try { raw = JSON.parse(res.choices?.[0]?.message?.content ?? "{}"); } catch { raw = null; }
  return parseCoverPick(raw, pics.length);
}

export async function proposeCoverPhotos(db: SupabaseClient, userId: string, deadline: number, now = Date.now()): Promise<string | null> {
  const before = new Date(now - COVER_MIN_AGE_DAYS * 86_400_000).toISOString();
  // Items checked in the last 60 days (picked, skipped or "already fine") aren't checked again.
  const since = new Date(now - 60 * 86_400_000).toISOString();
  const { data: checked } = await db.from("app_events").select("detail").eq("user_id", userId).eq("code", "advisor.cover_checked").gte("created_at", since).limit(5000);
  const done = new Set<string>();
  for (const c of checked ?? []) for (const id of ((c.detail as { ids?: string[] } | null)?.ids ?? [])) done.add(id);
  const skipped = await skippedRecently(db, userId, "cover_photos", now);
  const { data } = await db.from("drafts").select("id, ebay_listing_id, title, photo_urls, suggested_price")
    .eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null).is("lot_parent_id", null).lt("ebay_listed_at", before)
    .order("suggested_price", { ascending: false }).limit(400);
  const todo = (data ?? []).filter((d) => !done.has(String(d.ebay_listing_id)) && !skipped.has(String(d.ebay_listing_id)) && (d.photo_urls as string[] | null)?.length && (d.photo_urls as string[]).length >= 2).slice(0, COVER_PHOTOS_PER_DAY);
  const items: Parameters<typeof createProposal>[3] = [];
  const looked: string[] = [];
  for (const d of todo) {
    if (Date.now() > deadline - 8_000) break;
    const pics = d.photo_urls as string[];
    let pick: { index: number; why: string } | null = null;
    try { pick = await aiCoverPick(userId, pics); } catch (e) { if ((e as Error).message === "ai-cap") break; continue; }
    looked.push(String(d.ebay_listing_id));
    if (!pick) continue;
    items.push({ listingId: String(d.ebay_listing_id), draftId: String(d.id), title: String(d.title ?? ""), action: { pickedUrl: pics[pick.index], from: 1, to: pick.index + 1, thumb: pics[pick.index] }, reason: pick.why ? `AI: ${pick.why}.` : null });
  }
  if (looked.length) await logAppEvent(db, userId, { source: "cron", level: "info", code: "advisor.cover_checked", message: `Checked first photos on ${looked.length} listings.`, detail: { ids: looked } }).catch(() => false);
  if (!items.length) return null; // nothing to ask; keep any open request as is
  return createProposal(db, userId, "cover_photos", items, { headline: `Move a better photo to the front on ${items.length} listing${items.length === 1 ? "" : "s"}?`, lines: coverLines(items.length), count: items.length }, now);
}

function reviseItemXml(listingId: string, pictures: string[]): string {
  return `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>${listingId}</ItemID><PictureDetails>${pictures.slice(0, 24).map((u) => `<PictureURL>${u.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</PictureURL>`).join("")}</PictureDetails></Item></ReviseFixedPriceItemRequest>`;
}

async function execCoverPhotos(db: SupabaseClient, userId: string, items: Claimed[], deadline: number): Promise<ExecResult> {
  const out: ExecResult = { done: [], failed: [], stale: [] };
  for (const it of items) {
    if (Date.now() > deadline) { out.reason = "Ran out of time; approve the rest again."; break; }
    const listingId = String(it.ebay_listing_id ?? "");
    const live = await getLiveItem(listingId);
    if ("error" in live || live.status !== "Active") { out.stale.push(it.id); continue; }
    const next = reorderPictures(live.pictures, String(it.action.pickedUrl ?? ""));
    if (!next) { out.stale.push(it.id); continue; }
    const r = parseTradingResponse((await tradingRequest("ReviseFixedPriceItem", reviseItemXml(listingId, next))).body);
    if (!r.ok) { out.failed.push({ id: it.id, error: describeTradingErrors(r, "eBay didn't take the new photo order") }); continue; }
    if (it.draft_id) await db.from("drafts").update({ photo_urls: next, thumbnail_url: next[0] }).eq("id", it.draft_id).eq("user_id", userId);
    out.done.push(it.id);
  }
  return out;
}

// ---------- 8. Last-chance auction ----------

export async function proposeLastChance(db: SupabaseClient, userId: string, connection: EbayConnectionContext, now = Date.now()): Promise<string | null> {
  const active = await ebayContext.run(connection, () => fetchAllOfListType("ActiveList"));
  if (isListTypeError(active)) return null;
  const listings = active.items.map((x) => toListing(x, "active"));
  const { data } = await selectAllRows<Record<string, unknown>>(() => db.from("drafts").select("id, ebay_listing_id, best_offer_floor").eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null), { maxRows: 20_000 });
  const draftOf = new Map(data.map((d) => [String(d.ebay_listing_id), d]));
  const skipped = await skippedRecently(db, userId, "last_chance", now);
  const c = lastChanceCandidates(listings.filter((l) => !skipped.has(l.listingId) && draftOf.has(l.listingId)).map((l) => {
    const d = draftOf.get(l.listingId)!;
    const floor = d.best_offer_floor == null ? null : Number(d.best_offer_floor);
    return { listingId: l.listingId, draftId: String(d.id), title: l.title, price: l.price ?? 0, floor, listedAt: l.startTime, watchCount: l.watchCount, quantitySold: 0 };
  }), now).slice(0, 50);
  const items = c.map((x) => ({ listingId: x.listingId, draftId: x.draftId, title: x.title, action: { price: x.price, startPrice: x.startPrice, ageDays: x.ageDays }, reason: `${x.ageDays} days live, no watchers, no sale.` }));
  return createProposal(db, userId, "last_chance", items, { headline: `Try a 7-day auction on ${items.length} item${items.length === 1 ? "" : "s"} that haven't sold in a year?`, lines: lastChanceLines(c), count: items.length }, now);
}

/** The live listing as a 7-day auction (same photos, words, category, policies). */
async function auctionItem(live: LiveItem, draft: Record<string, unknown>, startPrice: number, shippingProfileId: string, profiles: { returnProfileId: string | null; paymentProfileId: string | null }): Promise<TradingItemInput> {
  const pkg = buildPackageWeightAndSize(draft.item_type as string | null, draft.size as string | null, draft.material as string | null, "typed", String(draft.title ?? live.title));
  const declared = declaredPackage(draft.package_override as never, {
    weightOz: pkg.weight.unit === "OUNCE" ? pkg.weight.value : pkg.weight.value * 16,
    packageType: "packageType" in pkg ? (pkg as { packageType?: string }).packageType : undefined,
    lengthIn: pkg.dimensions.length, widthIn: pkg.dimensions.width, heightIn: pkg.dimensions.height,
  });
  return {
    title: live.title,
    descriptionHtml: live.descriptionHtml || String(draft.description ?? live.title),
    categoryId: live.categoryId ?? undefined,
    conditionId: live.conditionId ?? undefined,
    conditionDescription: live.conditionDescription,
    aspects: live.specifics,
    pictureUrls: live.pictures,
    price: startPrice,
    quantity: 1,
    sku: live.sku,
    storeCategoryId: live.storeCategoryId,
    package: { weightOz: declared.weightOz, lengthIn: declared.lengthIn, widthIn: declared.widthIn, heightIn: declared.heightIn, packageType: declared.packageType },
    bestOffer: null, // auctions never carry Best Offer
    forAdd: true,
    auctionDays: LAST_CHANCE_AUCTION_DAYS,
    uuid: listingUuid(String(draft.id), `auction-${live.itemId}`),
    postalCode: listingPostalCode(),
    policies: { shippingProfileId, returnProfileId: profiles.returnProfileId, paymentProfileId: profiles.paymentProfileId },
  };
}

async function execLastChance(db: SupabaseClient, userId: string, connection: EbayConnectionContext, items: Claimed[], deadline: number): Promise<ExecResult> {
  const out: ExecResult = { done: [], failed: [], stale: [] };
  const pol = await inventoryRequest("GET", "/sell/account/v1/fulfillment_policy?marketplace_id=EBAY_US").catch(() => null);
  const choice = chooseCalculatedPolicy(pol && pol.status < 400 ? summarizeFulfillmentPolicies((pol.data as { fulfillmentPolicies?: RawFulfillmentPolicy[] }).fulfillmentPolicies ?? []) : null, connection.policies.shippingCalculatedId);
  if (!choice.ok) return { ...out, reason: choice.error };
  const profiles = await loadSellerProfiles(userId, connection.policies.returnPolicyId);
  for (const it of items) {
    if (Date.now() > deadline - 10_000) { out.reason = "Ran out of time; approve the rest again."; break; }
    const listingId = String(it.ebay_listing_id ?? "");
    const live = await getLiveItem(listingId);
    const price = Number(it.action.price);
    const start = Number(it.action.startPrice);
    // Re-check: still live, nobody watching, unsold, same price.
    if ("error" in live || live.status !== "Active" || (live.watchCount ?? 1) > 0 || live.quantitySold > 0 || live.price == null || Math.round(live.price * 100) !== Math.round(price * 100) || live.inventoryModel) { out.stale.push(it.id); continue; }
    const { data: draft } = await db.from("drafts").select("*").eq("id", it.draft_id ?? "").eq("user_id", userId).maybeSingle();
    if (!draft) { out.stale.push(it.id); continue; }
    const item = await auctionItem(live, draft as Record<string, unknown>, start, choice.policyId, profiles);
    const call = async (name: "VerifyAddItem" | "AddItem") => parseTradingResponse((await legacyTradingRequest(name, tradingRequestXml(name, buildTradingItemXml(item)), TRADING_COMPAT_LEVEL)).body);
    // 1) eBay must accept the auction BEFORE the fixed-price listing ends.
    const verify = await call("VerifyAddItem");
    if (!verify.ok) { out.failed.push({ id: it.id, error: `eBay wouldn't take it as an auction: ${describeTradingErrors(verify)}. The listing was left as it is.` }); continue; }
    // 2) End the fixed-price listing, 3) list the auction.
    const ended = await endItemByListingId(listingId);
    if (!ended.success) { out.failed.push({ id: it.id, error: `Couldn't end the fixed-price listing: ${ended.error ?? "eBay error"}. Nothing changed.` }); continue; }
    let add = await call("AddItem");
    if (!add.ok && add.errors.length === 0) add = await call("AddItem"); // lost answer: same UUID, safe
    if (!add.ok || !add.itemId) {
      // Put the fixed-price listing back so the item is never left off eBay.
      const back = await relistItemByListingId(listingId);
      if (back.success && back.newItemId) await saveListingLink(db, userId, String(draft.id), back.newItemId);
      out.failed.push({ id: it.id, error: `eBay didn't list the auction (${describeTradingErrors(add)}). ${back.success ? "Your fixed-price listing was put back." : `Putting the fixed-price listing back failed too: relist it from Inventory → Ended. (${back.error ?? ""})`}` });
      continue;
    }
    await saveListingLink(db, userId, String(draft.id), add.itemId);
    const endsAt = new Date(Date.now() + LAST_CHANCE_AUCTION_DAYS * 86_400_000).toISOString();
    await db.from("automation_proposal_items").update({ action: { ...it.action, auctionItemId: add.itemId, oldListingId: listingId, endsAt } }).eq("id", it.id).eq("user_id", userId);
    out.done.push(it.id);
  }
  return out;
}

/**
 * Morning: an auction that ended with no bids goes back to Drafts at its old
 * price (draft unlinked, price restored), so it shows up in the next
 * "List drafts" request. Nothing relists by itself.
 */
export async function returnUnsoldAuctions(db: SupabaseClient, userId: string, connection: EbayConnectionContext, now = Date.now()): Promise<number> {
  const { data } = await db.from("automation_proposal_items").select("id, draft_id, action, proposal_id").eq("user_id", userId).eq("exec_status", "done").not("action->>auctionItemId", "is", null).is("action->>settled", null).limit(200);
  let n = 0;
  for (const r of data ?? []) {
    const a = (r.action ?? {}) as Record<string, unknown>;
    if (Date.parse(String(a.endsAt ?? "")) > now) continue;
    const live = await ebayContext.run(connection, () => getLiveItem(String(a.auctionItemId)));
    if ("error" in live) continue;
    if (live.status === "Active") continue; // not over yet
    const sold = live.quantitySold > 0;
    if (!sold && r.draft_id) {
      await db.from("drafts").update({ ebay_listing_id: null, ebay_listed_at: null, suggested_price: Number(a.price) || null }).eq("id", r.draft_id).eq("user_id", userId).eq("ebay_listing_id", String(a.auctionItemId));
      n++;
    }
    await db.from("automation_proposal_items").update({ action: { ...a, settled: sold ? "sold" : "returned_to_drafts", settledAt: new Date(now).toISOString() } }).eq("id", r.id).eq("user_id", userId);
  }
  return n;
}

// ---------- executor ----------

export async function executeRound4(kind: "list_drafts" | "cover_photos" | "last_chance", items: Claimed[], ctx: { db: SupabaseClient; userId: string; connection: EbayConnectionContext; deadline: number }): Promise<ExecResult> {
  if (kind === "list_drafts") return execListDrafts(ctx.db, ctx.userId, items);
  if (kind === "cover_photos") return execCoverPhotos(ctx.db, ctx.userId, items, ctx.deadline);
  return execLastChance(ctx.db, ctx.userId, ctx.connection, items, ctx.deadline);
}

