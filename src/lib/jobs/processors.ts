// What each background job actually does. Server only. Every external
// dependency is injectable so the whole pipeline can be tested end to end
// with mocked AI / eBay / database.
import { looksOutOfCredit, OUT_OF_CREDIT_MESSAGE, OUT_OF_CREDIT_WAITING } from "@/lib/ai-credit";
import { isPrivatePhotoRef } from "@/lib/private-photos";
import { emptyPrivatePhotos, externalPhotoUrls, OPENAI_URL_TTL_S, resolveImagesForOpenAI } from "@/lib/private-photos-server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiResult } from "@/lib/ai-result";
import { currentConfidence, isMixedResult } from "@/lib/ai-result";
import { analyzeAndEnrich, isOwnPhotoUrl } from "@/lib/analyze-core";
import type { Correction } from "@/lib/learned-fixes";
import { loadLearnedRules, loadTitleFixes } from "@/lib/learned-fixes-server";
import { titleFixesPromptText } from "@/lib/learned-fixes";
import { loadSellerHistory } from "@/lib/seller-history-server";
import type { HistoryLookup } from "@/lib/seller-history";
import { AI_LIMIT_WAITING_DAY, AI_LIMIT_WAITING_MONTH, checkAndConsumeAiUsage, msUntilLimitReset, type UsageCheckResult } from "@/lib/ai-usage";
import { buildDraftPayload } from "@/lib/draft-payload";
import { logStepTiming, type TimingStep } from "@/lib/step-timing";
import { PRESETS_DEFAULT, type ShippingPresetSettings } from "@/lib/shipping-presets";
import { draftRowFromBody, withoutMissingColumn } from "@/lib/draft-row";
import { ebayConnectionForUser } from "@/lib/ebay-connection";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { groupPhotosCore, lookSplitCore, type GroupChunkResult, type GroupImagePart, type LookChunkResult } from "@/lib/group-photos-core";
import type { PriceSuggestion } from "@/lib/pricing";
import { computePriceSuggestion, type PriceInput } from "@/lib/pricing-suggest";
import { publishDraft, type PublishContext } from "@/lib/publish-draft";
import { MAX_ANALYSIS_PHOTOS } from "@/lib/photo-plan";
import { joinLookAnswers, lookChunks, type LookAnswer } from "@/lib/look-split";
import { aiCoverIndex, withCoverFirst } from "@/lib/photo-enhance";
import { detectCardsCore, type CardDetectResult } from "@/lib/card-detect-core";
import { applyCardChunk, initialCardScan, nextCardChunk, planCardItems, type CardScanState } from "@/lib/server-card-grouping";
import { applyChunk, initialGroupingState, isGroupingDone, nextChunk, type GroupingState } from "./grouping-state";
import type { Job, JobKind, JobStore, NewJob, Outcome } from "./types";
import { parseSpeedSettings, defaultCostFor, floorPercentFor, templateFor, applyTemplateSpecifics, AUTO_LIST_DELAY_MS, type SpeedSettings } from "@/lib/speed-settings";
import { decidePrice, floorFromPercent, type AutopilotPrice, type HouseInput } from "@/lib/price-autopilot";
import { autoListGate, readyCheck } from "@/lib/auto-list";
import { skuRequired } from "@/lib/sku-assign";
import { getListingReadiness } from "@/lib/listing-readiness";
import { checkPriceAndFloor, withPriceCheck } from "@/lib/offer-floor";
import type { OwnSummary } from "@/lib/own-sales-pricing";
import { ownSalesSummary } from "@/lib/own-sales-pricing";
import { houseInput } from "@/lib/house-prices-server";
import { presetsWithLearning } from "@/lib/shipping-presets-server";
import { notify } from "@/lib/notify-server";
import { cachedOwnSales } from "@/lib/own-sales-cache";
import { findDuplicates, type DupRow } from "@/lib/duplicates";
import { selectAllRows } from "@/lib/db-pages";
import type { Processor, ProcessorContext } from "./worker";
import { isUsersPhotoUrl } from "./server";
import { tagPhotoNumbers } from "@/lib/quick-facts";
import { processPrice, type PriceJobDeps } from "./price-job";
import { createPriceBatcher, keepAutoAcceptShare, reviseListingFloor } from "@/lib/ebay-price";
import { invalidateListings } from "@/lib/ebay-listings";
import { loadSellingWordsPrompt } from "@/lib/selling-words-server";
import { phoneWait, withArrived } from "@/lib/phone-app";
import { phoneArrived } from "@/lib/phone-app-server";
import { backstopDecision, groupBackstopDecision, BACKSTOP_RECHECK_MS, HEARTBEAT_STALE_MS, photoIdOf, type SessionStatus } from "@/lib/batch-session";
import { aheadInLine, MAX_TURN_WAIT_MS, type LineEntry } from "@/lib/sku-order";

export interface DraftWriter {
  /** Draft already made by this job (idempotency), or null. */
  findBySourceJob(jobId: string, userId: string): Promise<string | null>;
  /** Inserts the row with source_job_id = jobId; returns the id (existing one on a duplicate). */
  insert(jobId: string, row: Record<string, unknown>): Promise<string>;
  /**
   * Check photos re-read (Dec 15): writes a fresh AI read over an existing
   * draft. Keeps its SKU, cost and store shelf; only while it's not listed or
   * scheduled. False = the draft is gone or went live meanwhile.
   */
  replace?(userId: string, draftId: string, row: Record<string, unknown>): Promise<boolean>;
}

/** Fields a re-read never overwrites (the seller's own choices and ids). */
export const REREAD_KEEP = ["user_id", "custom_sku", "cost_basis", "store_category_id", "store_category_name", "source_job_id", "ebay_listing_id", "lot_parent_id", "lot_items"] as const;

export interface ProcessorDeps {
  apiKey: string | undefined;
  store: JobStore;
  drafts: DraftWriter;
  checkAiUsage(userId: string, amount: number): Promise<UsageCheckResult>;
  analyze: typeof analyzeAndEnrich;
  /** Private draft photo links -> signed URLs for OpenAI (identity when there are none). */
  resolveImages: (images: { url?: string }[], userId: string) => Promise<{ url?: string }[]>;
  price(input: PriceInput): Promise<PriceSuggestion>;
  fetchImageBase64(url: string, userId?: string): Promise<string | undefined>;
  ebayConnection(userId: string): Promise<EbayConnectionContext | null>;
  publish(ctx: Omit<PublishContext, "supabase">, draftId: string, opts?: { verifyOnly?: boolean; scheduleAt?: string }): Promise<{ status: number; json: Record<string, unknown> }>;
  groupChunk(apiKey: string, parts: GroupImagePart[]): Promise<GroupChunkResult>;
  /** SKU-card search for one chunk of photo URLs (Dec 12). Optional = card batches fall back to AI grouping. */
  detectCards?(apiKey: string, imageUrls: string[]): Promise<CardDetectResult>;
  /** Split by look for a stretch with no SKU photos (Dec 14). Optional = big items are held whole. */
  lookChunk?(apiKey: string, parts: GroupImagePart[], context: number): Promise<LookChunkResult>;
  /** Photos whose stored file is empty/missing (OpenAI refuses them). Optional = none. */
  emptyPhotos?(userId: string, urls: string[]): Promise<Set<string>>;
  /** Which of these SKUs other drafts already hold. Optional = none. */
  usedSkus?(userId: string, codes: string[]): Promise<Set<string>>;
  /** "Learn my fixes" rules for a seller ([] when off). Optional. */
  learnedRules?(userId: string): Promise<Correction[]>;
  /** "AI learns your history" lookup for a seller (null when off). Optional. */
  sellerHistory?(userId: string): Promise<HistoryLookup | null>;
  /** Plan item 25: prompt text with the seller's own title fixes. */
  titleHints?(userId: string): Promise<string>;
  /** Settings → Shipping presets (defaults when missing). Optional. */
  shippingPresets?(userId: string): Promise<ShippingPresetSettings>;
  /** Step timing for App health (best-effort). Optional. */
  logTiming?(userId: string, step: TimingStep, ms: number, detail?: Record<string, unknown>): Promise<unknown>;
  /** Speed plan: Settings → Listing speed (floor %, default costs, auto-list). Optional = defaults. */
  speedSettings?(userId: string): Promise<SpeedSettings>;
  /** Speed plan: the seller's own sold prices for this item (price autopilot). Optional. */
  ownSummary?(userId: string, q: { title: string; brand: string; itemType: string; size: string }): Promise<OwnSummary | null>;
  /** One "AI out of credit" alert to the seller (deduped per day). Optional. */
  creditAlert?(userId: string): Promise<unknown>;
  /** The seller's own listing prices (house pricing). Optional; absent = skipped. */
  houseSummary?(userId: string, q: { title: string; brand: string; itemType: string; size: string; condition?: string }): Promise<HouseInput | null>;
  /** Speed plan: anything in Listflow that looks like this item (duplicate catcher). Optional = none. */
  duplicates?(userId: string, q: { title: string | null; brand: string | null; size: string | null }, excludeId: string): Promise<number>;
  /**
   * Wait your turn (Dec 15): this publish's SKU and the batch's other items
   * still on their way (publish jobs; for auto-list also items still being
   * read). Optional = no waiting.
   */
  publishLine?(job: Job, draftId: string): Promise<{ selfSku: string | null; others: LineEntry[] }>;
  /** Speed plan: the draft as it is now (auto-list re-checks before publishing). Optional. */
  draftState?(userId: string, draftId: string): Promise<{ updatedAt: string | null; listed: boolean } | null>;
  /** Bulk price changes (Dec 2026). Optional = price jobs go to "needs a look". */
  priceJobs?: PriceJobDeps;
  /**
   * No work lost (Dec 2026): the batch page's server copy, for analysis
   * backstops. undefined = couldn't read; null = no such batch. Optional =
   * backstops run straight away.
   */
  batchSession?(userId: string, sessionId: string): Promise<SessionStatus | null | undefined>;
  /** A backstop the server takes over becomes a normal job (shown in the tray / Batches). */
  takeOverBackstop?(job: Job): Promise<void>;
  /**
   * Takes a quiet batch over: its photos move into this job, then its server
   * copy is closed, in one step that fails if the page came back. Returns the
   * job's new input, or null (page is back, or a photo isn't uploaded).
   */
  takeOverBatch?(job: Job, sessionId: string): Promise<Record<string, unknown> | null>;
  /** iPhone photo app: which of this waiting batch's photos have arrived. */
  phoneArrived?(job: Job, count: number): Promise<{ have: Set<number>; lastAt: number }>;
  /** Saves a job's new input (a phone batch that stopped waiting). */
  saveInput?(job: Job, input: Record<string, unknown>): Promise<void>;
  env?: Record<string, string | undefined>;
}

// Bulk price drops: one seller's price jobs that run together go to eBay 4 per call.
const priceConnections = new Map<string, EbayConnectionContext>();
const priceBatcher = createPriceBatcher({ run: (key, fn) => ebayContext.run(priceConnections.get(key)!, fn) });

const errMsg = (e: unknown) => (typeof e === "string" ? e : (e as Error)?.message) || "Unexpected error";
const isRate = (e: unknown) => !looksOutOfCredit(errMsg(e)) && (!!(e as { isRateLimit?: boolean })?.isRateLimit || /rate limit|\b429\b|too many requests|call usage|usage limit|(?:error|code)\s*:?\s*518\b/i.test(errMsg(e)));

export function photoUrlsOf(input: Record<string, unknown>): string[] {
  const raw = Array.isArray(input.photoUrls) ? input.photoUrls : [];
  return raw.filter((u): u is string => typeof u === "string" && (isOwnPhotoUrl(u) || isPrivatePhotoRef(u)));
}

// ---------- out of AI credit (Dec 13, 2026) ----------
// Dec 11: OpenAI credit ran out mid-batch and 9 items went straight to
// "failed". Now the job waits and tries again every 15 minutes for up to 2
// days (no attempt used), and the seller gets one alert. Adding credit is
// the only fix; the batch then finishes by itself.
export const CREDIT_WAIT_MS = 15 * 60_000;
export const CREDIT_WAIT_MAX_MS = 48 * 3_600_000;
export function outOfCreditOutcome(job: Job, deps: Pick<ProcessorDeps, "creditAlert">, now = Date.now()): Outcome {
  void deps.creditAlert?.(job.user_id).catch(() => {});
  const age = now - Date.parse(job.created_at);
  return Number.isFinite(age) && age < CREDIT_WAIT_MAX_MS
    ? { type: "later", ms: CREDIT_WAIT_MS, error: OUT_OF_CREDIT_WAITING }
    : { type: "dead", error: OUT_OF_CREDIT_MESSAGE };
}

// ---------- AI usage limit reached (Dec 23, 2026) ----------
// The daily safety limit used to fail the rest of a big batch for good. Now
// the job waits for the reset (no attempt used, finished parts kept) and
// carries on by itself. Only a month limit more than two days away stops it.
export const LIMIT_WAIT_MAX_MS = 48 * 3_600_000;
export function aiLimitOutcome(job: Pick<Job, "id">, usage: Pick<UsageCheckResult, "message" | "reason">, result?: Record<string, unknown>, now = Date.now()): Outcome {
  const wait = usage.reason ? msUntilLimitReset(usage.reason, now) : Infinity;
  if (!usage.reason || wait > LIMIT_WAIT_MAX_MS) return { type: "dead", error: usage.message, ...(result ? { result } : {}) };
  // Spread over the first 10 minutes, so a whole batch doesn't start in one second.
  const spread = [...job.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 600, 0) * 1000;
  return { type: "later", ms: wait + 5_000 + spread, error: usage.reason === "day" ? AI_LIMIT_WAITING_DAY : AI_LIMIT_WAITING_MONTH, ...(result ? { result } : {}) };
}

// ---------- analyze: photos -> AI (Pass A/B, category, specifics, title) -> price -> draft ----------
export async function processAnalyze(job: Job, ctx: ProcessorContext, deps: ProcessorDeps): Promise<Outcome> {
  const userId = job.user_id;
  // Idempotent: a draft made by an earlier (interrupted) run is reused.
  // Check photos re-read: the draft already exists and is rewritten in place.
  const replaceId = typeof job.input.replaceDraftId === "string" && job.input.replaceDraftId ? job.input.replaceDraftId : null;
  const existing = replaceId ? null : job.draft_id ?? (await deps.drafts.findBySourceJob(job.id, userId));
  if (existing) return { type: "done", draftId: existing, result: { ...(job.result ?? {}), analysis: undefined } };

  // No work lost (Dec 2026): a backstop waits while the batch page is alive
  // and finishes the item here only if the page went quiet mid-analysis.
  const backstop = job.input.backstop as { sessionId?: unknown } | undefined;
  if (backstop && typeof backstop === "object" && typeof backstop.sessionId === "string" && deps.batchSession) {
    const session = await deps.batchSession(userId, backstop.sessionId).catch(() => undefined);
    const decision = backstopDecision(session, job.item_key, job.created_at, Date.now());
    if (decision === "skip") return { type: "done", result: { skipped: "Finished in the app" } };
    if (decision === "wait") return { type: "later", ms: BACKSTOP_RECHECK_MS };
    await deps.takeOverBackstop?.(job).catch(() => {});
  }

  const allUrls = photoUrlsOf(job.input);
  if (allUrls.length === 0) return { type: "dead", error: "No uploaded photos for this item." };
  if (!deps.apiKey) return { type: "dead", error: "OPENAI_API_KEY is not configured on the server." };
  // Empty photo files (a failed upload) are left out: OpenAI refuses the whole
  // read for one, and eBay would show a broken picture.
  const empty = deps.emptyPhotos ? await deps.emptyPhotos(job.user_id, allUrls).catch(() => new Set<string>()) : new Set<string>();
  const urls = empty.size && empty.size < allUrls.length ? allUrls.filter((u) => !empty.has(u)) : allUrls;

  const r: Record<string, unknown> = { ...(job.result ?? {}) };
  if (!r.analysis) {
    const usage = await deps.checkAiUsage(userId, 1);
    if (!usage.allowed) return aiLimitOutcome(job, usage);
    const conn = await deps.ebayConnection(userId).catch(() => null);
    const runWithEbay = conn ? <T,>(fn: () => Promise<T>) => ebayContext.run(conn, fn) : null;
    try {
      const images = await deps.resolveImages(urls.slice(0, MAX_ANALYSIS_PHOTOS).map((url) => ({ url })), userId);
      const rules = deps.learnedRules ? await deps.learnedRules(userId).catch(() => []) : [];
      const history = deps.sellerHistory ? await deps.sellerHistory(userId).catch(() => null) : null;
      const hints = deps.titleHints ? await deps.titleHints(userId).catch(() => "") : "";
      const fillStart = Date.now();
      const { enriched, timings } = await deps.analyze(deps.apiKey, images, runWithEbay, rules, history, hints);
      r.analysis = enriched;
      r.timings = timings;
      await deps.logTiming?.(userId, "ai_fill", Date.now() - fillStart, { ok: true, photos: images.length, route: "queue" }).catch(() => {});
    } catch (e) {
      // Out of AI credit: stop now with a plain message; Retry after adding credit.
      if ((e as { outOfCredit?: boolean })?.outOfCredit || looksOutOfCredit(errMsg(e))) return outOfCreditOutcome(job, deps);
      return { type: "retry", error: errMsg(e), rateLimited: isRate(e) };
    }
    // Checkpoint: a retry after this point never pays for the AI again.
    if (!(await ctx.checkpoint(r))) return { type: "retry", error: "Lost the job lease" };
  }
  // The server's card grouping had a doubt about this item's photos: hold the
  // draft ("check the photos") exactly like the AI's own mixed-item flag.
  const groupCheck = typeof job.input.checkPhotos === "string" && job.input.checkPhotos ? job.input.checkPhotos.slice(0, 400) : null;
  const skuNoteIn = typeof job.input.skuNote === "string" && job.input.skuNote ? job.input.skuNote.slice(0, 200) : null;
  const analysis = (groupCheck ? { ...(r.analysis as AiResult), mixedItems: true } : r.analysis) as AiResult;

  if (r.pricing === undefined) {
    try {
      // Speed plan P1-6 on the server too: own sold history, own listings and
      // comps, looked up side by side (Dec 18: they used to run one by one).
      const q = { title: analysis.suggestedTitle ?? "", brand: analysis.brand ?? "", itemType: analysis.itemType ?? "", size: analysis.size ?? "" };
      const [own, comps, house] = await Promise.all([
        deps.ownSummary ? deps.ownSummary(userId, q).catch(() => null) : Promise.resolve(null),
        deps.fetchImageBase64(urls[0], userId).catch(() => undefined).then((image) => deps.price({
          title: analysis.suggestedTitle,
          brand: analysis.brand,
          condition: analysis.condition as PriceInput["condition"],
          image,
          itemType: analysis.itemType,
          size: analysis.size,
          shippingMode: "calculated",
        })).catch(() => null),
        deps.houseSummary ? deps.houseSummary(userId, { ...q, condition: analysis.condition ?? "" }).catch(() => null) : Promise.resolve(null),
      ]);
      r.pricing = deps.ownSummary ? decidePrice(comps, own, house) : comps;
    } catch {
      r.pricing = null; // falls back to the built-in estimate, same as the browser
    }
    await ctx.checkpoint(r);
  }

  const presets = deps.shippingPresets ? await deps.shippingPresets(userId).catch(() => PRESETS_DEFAULT) : PRESETS_DEFAULT;
  const speed = deps.speedSettings ? await deps.speedSettings(userId).catch(() => parseSpeedSettings(null)) : null;
  const tpl = speed ? templateFor(speed, analysis.itemType) : null;
  // AI's first-photo pick (biggest graphic side first, Sel Dec 10).
  // A re-read keeps the order the seller just arranged on Check photos.
  const photoOrder = replaceId ? urls : withCoverFirst(urls, aiCoverIndex((analysis as { coverPhoto?: unknown }).coverPhoto, Math.min(urls.length, MAX_ANALYSIS_PHOTOS), (analysis as { tapePhotos?: unknown }).tapePhotos));
  // Shown beside brand/size and the SKU on the review card (Dec 23).
  const tagAt = tagPhotoNumbers((analysis as { tagPhotos?: unknown }).tagPhotos, Math.min(urls.length, MAX_ANALYSIS_PHOTOS))[0];
  const proof = {
    ...(tagAt !== undefined ? { tagPhoto: urls[tagAt] } : {}),
    ...(isUsersPhotoUrl(job.input.skuPhoto, userId) ? { skuPhoto: job.input.skuPhoto as string } : {}),
  };
  const built = buildDraftPayload(applyTemplateSpecifics(analysis, tpl), r.pricing as PriceSuggestion | null, photoOrder, presets);
  // Speed plan: SKU from the item's card, default cost for its type, floor at
  // Settings % of the price (never under cost). Without speed settings
  // (older callers/tests) the payload is exactly as before.
  const sku = typeof job.input.sku === "string" && /^[A-Za-z0-9]{1,50}$/.test(job.input.sku) ? job.input.sku : undefined;
  const cost = speed ? defaultCostFor(speed, analysis.itemType) : null;
  const payload = speed
    ? {
        ...built, ...(sku ? { customSku: sku } : {}), costBasis: cost,
        bestOfferFloor: floorFromPercent(built.suggestedPrice, floorPercentFor(speed, analysis.itemType), cost),
        ...(tpl?.storeCategoryId ? { storeCategoryId: tpl.storeCategoryId, storeCategoryName: tpl.storeCategoryName ?? null } : {}),
      }
    : { ...built, ...(sku ? { customSku: sku } : {}) };
  // Photos the split by look wasn't sure about are ringed on Check photos.
  const unsureIn = Array.isArray(job.input.unsurePhotos) ? (job.input.unsurePhotos as unknown[]).filter((u): u is string => typeof u === "string" && urls.includes(u)) : [];
  if (unsureIn.length) {
    const base = (payload as { itemSpecifics?: Record<string, unknown> | null }).itemSpecifics ?? { categoryId: null, aspects: {}, measurements: [] };
    (payload as { itemSpecifics?: Record<string, unknown> | null }).itemSpecifics = { ...base, unsurePhotos: unsureIn };
  }
  let draftId: string;
  let skuNote: string | null = null;
  if (replaceId) {
    if (!deps.drafts.replace) return { type: "dead", error: "Re-reading isn't available here." };
    try {
      const ok = await deps.drafts.replace(userId, replaceId, draftRowFromBody(userId, payload));
      if (!ok) return { type: "dead", error: "That item was listed or deleted meanwhile, so it wasn't read again." };
    } catch (e) {
      return { type: "retry", error: `Saving the draft failed: ${errMsg(e)}` };
    }
    // Never auto-lists: the seller just reorganised this batch by hand.
    const check = await serverReady(job, replaceId, analysis, payload, r.pricing as AutopilotPrice | null, speed, sku ?? null, deps);
    return {
      type: "done",
      draftId: replaceId,
      result: {
        title: analysis.suggestedTitle ?? "",
        thumbnail: photoOrder[0],
        price: payload.suggestedPrice,
        floor: payload.bestOfferFloor,
        reread: true,
        ...proof,
        ready: check.ready,
        reasons: [...(skuNoteIn ? [skuNoteIn] : []), ...check.reasons].slice(0, 5),
        timings: r.timings,
      },
    };
  }
  try {
    const row = draftRowFromBody(userId, payload);
    try {
      draftId = await deps.drafts.insert(job.id, row);
    } catch (e) {
      // The SKU is already on another item (a misread SKU card, or a reshoot):
      // save the item without it instead of losing it.
      if (!sku || !/custom_sku/i.test(errMsg(e))) throw e;
      const { custom_sku: _drop, ...rest } = row as Record<string, unknown>;
      void _drop;
      draftId = await deps.drafts.insert(job.id, rest);
      skuNote = `SKU ${sku} is already used by another item, so this one was saved without a SKU.`;
    }
  } catch (e) {
    return { type: "retry", error: `Saving the draft failed: ${errMsg(e)}` };
  }
  const check = await serverReady(job, draftId, analysis, payload, r.pricing as AutopilotPrice | null, speed, skuNote ? null : sku ?? null, deps);
  const auto = speed ? await scheduleAutoList(job, draftId, analysis, payload, r.pricing as AutopilotPrice | null, speed, deps).catch(() => null) : null;
  return {
    type: "done",
    draftId,
    result: {
      ...(auto ? { autoList: auto } : {}),
      title: analysis.suggestedTitle ?? "",
      thumbnail: photoOrder[0],
      price: payload.suggestedPrice,
      floor: payload.bestOfferFloor,
      sku: skuNote ? null : sku ?? null,
      ...proof,
      // The batch page turns a handed-off item back into a normal card from
      // this (Sel, Dec 14): the AI answer, its pricing, the photo order and
      // what the draft was saved with.
      card: {
        analysis,
        pricing: r.pricing ?? null,
        photoOrder,
        cost: payload.costBasis ?? null,
        storeCategory: payload.storeCategoryId ? { id: payload.storeCategoryId, name: payload.storeCategoryName ?? "" } : null,
      },
      ready: check.ready && !groupCheck,
      reasons: [...(groupCheck ? [groupCheck] : []), ...(skuNote ? [skuNote] : []), ...(skuNoteIn ? [skuNoteIn] : []), ...check.reasons].slice(0, 5),
      timings: r.timings,
    },
  };
}

// ---------- publish: one draft -> eBay ----------
export async function processPublish(job: Job, _ctx: ProcessorContext, deps: ProcessorDeps): Promise<Outcome> {
  const draftId = typeof job.input.draftId === "string" ? job.input.draftId : null;
  if (!draftId) return { type: "dead", error: "No draft to publish." };
  const connection = await deps.ebayConnection(job.user_id).catch(() => null);
  if (!connection) return { type: "dead", error: "eBay isn't connected. Connect it in Settings, then retry." };
  if (job.input.auto === true) {
    // Auto-list (speed plan P1-7/P2): re-check everything after the Undo window.
    const why = await autoListStillOk(job, draftId, deps);
    if (why) return { type: "done", draftId, result: { skipped: why } };
    // No separate eBay check first: publishing runs eBay's own check before
    // it lists anything, so a failed check still stops it (one call saved).
  }
  // A batch goes on eBay lowest SKU first (Sel, Dec 15): wait while a lower
  // SKU of the same batch is still on its way. Never longer than
  // MAX_TURN_WAIT_MS after this was queued; a check that fails doesn't hold it up.
  if (deps.publishLine && Date.now() - Date.parse(job.created_at) < MAX_TURN_WAIT_MS) {
    const line = await deps.publishLine(job, draftId).catch(() => null);
    const turn = line ? aheadInLine(line.selfSku, line.others, Date.now()) : null;
    if (turn && turn.ahead > 0) return { type: "later", ms: turn.waitMs, error: `Waiting for SKU ${turn.first} to list first (lists in SKU order)` };
  }
  let res: { status: number; json: Record<string, unknown> };
  try {
    const scheduleAt = typeof job.input.scheduleAt === "string" ? job.input.scheduleAt : undefined;
    res = await deps.publish({ userId: job.user_id, connection }, draftId, scheduleAt ? { scheduleAt } : undefined);
  } catch (e) {
    return { type: "retry", error: errMsg(e), rateLimited: isRate(e) };
  }
  const j = res.json;
  if (j.success) return { type: "done", draftId, result: { listingId: j.listingId ?? null, url: j.url ?? null, warning: j.storeCategoryWarning ?? null } };
  const rawError = typeof j.error === "string" && j.error ? j.error : `eBay listing failed (HTTP ${res.status}).`;
  const error = job.input.auto === true ? `Not auto-listed: ${rawError}` : rawError;
  if (j.connect || j.reconnect) return { type: "dead", error };
  // eBay's call limit comes back as a 400 (Trading error 518): wait, don't fail it.
  if (res.status === 429 || isRate(error)) return { type: "retry", error, rateLimited: true };
  // 4xx = something about the draft (missing price/photo, SKU clash): fix it, don't hammer eBay.
  if (res.status >= 400 && res.status < 500) return { type: "dead", error };
  return { type: "retry", error, rateLimited: isRate(error) };
}

// ---------- group: a whole batch of photos -> items, then one analyze job per item ----------
const CHUNK_MS_RESERVE = 20_000;

/** Production deps.takeOverBatch. Safe to run again after a crash at any line. */
export async function takeOverBatch(db: SupabaseClient, job: Job, sessionId: string, now = Date.now()): Promise<Record<string, unknown> | null> {
  const save = async (input: Record<string, unknown>) => {
    const { error } = await db.from("listing_jobs").update({ input }).eq("id", job.id).eq("user_id", job.user_id);
    if (error) throw new Error(error.message);
  };
  const { data, error } = await db.from("batch_sessions").select("closed_at, state").eq("id", sessionId).eq("user_id", job.user_id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { backstop, ...rest } = job.input;
  const state = (data.state ?? {}) as { photos?: unknown; serverFinish?: { cards?: unknown } | null; takenBy?: unknown };
  let taken = rest;
  if (data.closed_at) {
    if (state.takenBy !== job.batch_id) return null;
  } else {
    const photos = (Array.isArray(state.photos) ? state.photos : []) as Array<{ url?: unknown; takenAt?: unknown; fileTime?: unknown }>;
    const photoUrls = photos.map((p) => p?.url).filter((u): u is string => isUsersPhotoUrl(u, job.user_id));
    if (!state.serverFinish || !photos.length || photoUrls.length !== photos.length) return null;
    // One clock for the whole batch, like the screen (groupingTimes).
    const clock = (["takenAt", "fileTime"] as const).find((k) => photos.every((p) => typeof p[k] === "number"));
    taken = { ...rest, photoUrls, ...(state.serverFinish.cards ? { cards: true, ...(clock ? { times: photos.map((p) => p[clock]) } : {}) } : {}) };
    // Photos are safe in the job BEFORE the batch's copy is let go.
    await save({ ...taken, backstop });
    const at = new Date(now).toISOString();
    const { data: closed, error: cErr } = await db.from("batch_sessions")
      .update({ closed_at: at, updated_at: at, state: { takenBy: job.batch_id, takenIds: photos.map(photoIdOf).filter(Boolean) } })
      .eq("id", sessionId).eq("user_id", job.user_id).is("closed_at", null)
      .in("step", ["upload", "grouping"]).lt("heartbeat_at", new Date(now - HEARTBEAT_STALE_MS).toISOString())
      .select("id");
    if (cErr) throw new Error(cErr.message);
    if (!closed?.length) return null; // the page came back meanwhile
  }
  const input = { ...taken, tookOver: true };
  await save(input);
  return input;
}

export async function processGroup(job: Job, ctx: ProcessorContext, deps: ProcessorDeps): Promise<Outcome> {
  // Safe to leave (Dec 22, 2026): waits while the batch page is alive, sorts
  // and reads the batch here only if the page went quiet before it could.
  const waiting = (job.input.backstop as { sessionId?: unknown } | undefined)?.sessionId;
  if (typeof waiting === "string") {
    const session = deps.batchSession ? await deps.batchSession(job.user_id, waiting).catch(() => undefined) : undefined;
    const decision = groupBackstopDecision(session, job.batch_id, job.created_at, Date.now());
    if (decision === "skip") return { type: "done", result: { skipped: "Sorted in the app" } };
    const input = decision === "run" ? await deps.takeOverBatch?.(job, waiting) : null;
    if (!input) return { type: "later", ms: BACKSTOP_RECHECK_MS };
    job = { ...job, input };
  }
  // iPhone photo app: the photos are still on their way from the phone.
  if (job.input.phone === true) {
    const all = photoUrlsOf(job.input);
    const got = await deps.phoneArrived?.(job, all.length).catch(() => null);
    if (!got) return { type: "later", ms: BACKSTOP_RECHECK_MS };
    const next = phoneWait(all.length, got.have.size, got.lastAt, Date.parse(job.created_at), Date.now());
    if (next.do === "wait") return { type: "later", ms: next.ms, error: `${got.have.size} of ${all.length} photos have arrived from the iPhone app` };
    if (next.do === "skip") return { type: "done", result: { skipped: "No photos arrived from the iPhone app" } };
    const input = withArrived(job.input, got.have);
    await deps.saveInput?.(job, input);
    job = { ...job, input };
  }
  const urls = photoUrlsOf(job.input);
  if (urls.length === 0) return { type: "dead", error: "No uploaded photos to group." };
  if (!deps.apiKey) return { type: "dead", error: "OPENAI_API_KEY is not configured on the server." };
  if (job.input.look === true) return processLookGroup(job, ctx, deps, urls);
  // SKU cards (Dec 12): read them here too, with the same rules as the
  // Batch Upload screen. No cards found = the AI groups by look, as before.
  if (job.input.cards === true && deps.detectCards && job.result?.cardsDone !== true) {
    const out = await processCardGroup(job, ctx, deps, urls);
    if (out) return out;
  }
  let state: GroupingState = (job.result?.grouping as GroupingState | undefined) ?? initialGroupingState();
  // Keeps "no cards here" across the saves below, so a resumed job never searches again.
  const carry = job.input.cards === true ? { cardsDone: true } : {};

  while (!isGroupingDone(state, urls.length)) {
    if (ctx.deadline - ctx.now() < CHUNK_MS_RESERVE) return { type: "continue", result: { ...carry, grouping: state } };
    const usage = await deps.checkAiUsage(job.user_id, 1);
    if (!usage.allowed) return aiLimitOutcome(job, usage, { ...carry, grouping: state });
    const chunk = nextChunk(state, urls.length);
    const chunkUrls = await deps.resolveImages(chunk.map((i) => ({ url: urls[i] })), job.user_id);
    const parts: GroupImagePart[] = chunkUrls.map((img) => ({ type: "image_url", image_url: { url: img.url as string, detail: "low" } }));
    let answer: GroupChunkResult;
    try {
      const groupStart = Date.now();
      answer = await deps.groupChunk(deps.apiKey, parts);
      await deps.logTiming?.(job.user_id, "grouping", Date.now() - groupStart, { ok: true, photos: parts.length, route: "queue" }).catch(() => {});
    } catch (e) {
      // Keep what's done; the retry resumes from this chunk.
      await ctx.checkpoint({ ...carry, grouping: state });
      if ((e as { outOfCredit?: boolean })?.outOfCredit || looksOutOfCredit(errMsg(e))) return outOfCreditOutcome(job, deps);
      return { type: "retry", error: errMsg(e), rateLimited: isRate(e) };
    }
    state = applyChunk(state, chunk, answer, urls.length);
    if (!(await ctx.checkpoint({ ...carry, grouping: state }))) return { type: "retry", error: "Lost the job lease" };
  }

  // Hand each item to analysis. Idempotent: item keys are fixed per group.
  const items: NewJob[] = state.groups.map((g, i) => ({
    user_id: job.user_id,
    batch_id: job.batch_id,
    item_key: `g${String(i).padStart(4, "0")}`,
    kind: "analyze",
    input: { photoUrls: g.map((idx) => urls[idx]) },
  }));
  await deps.store.enqueue(items);
  return {
    type: "done",
    result: { items: items.length, autoPlaced: state.autoPlaced.length, unusable: state.unusable },
  };
}

/** null = no SKU cards in this batch (fall through to AI grouping). */
async function processCardGroup(job: Job, ctx: ProcessorContext, deps: ProcessorDeps, urls: string[]): Promise<Outcome | null> {
  const total = urls.length;
  let scan: CardScanState = (job.result?.cardScan as CardScanState | undefined) ?? initialCardScan(total);
  while (scan.cursor < total) {
    if (ctx.deadline - ctx.now() < CHUNK_MS_RESERVE) return { type: "continue", result: { cardScan: scan } };
    const usage = await deps.checkAiUsage(job.user_id, 1);
    if (!usage.allowed) return aiLimitOutcome(job, usage, { cardScan: scan });
    const chunk = nextCardChunk(scan, total);
    let answer: CardDetectResult | null = null;
    try {
      const resolved = await deps.resolveImages(chunk.map((i) => ({ url: urls[i] })), job.user_id);
      answer = await deps.detectCards!(deps.apiKey!, resolved.map((x) => x.url as string));
    } catch (e) {
      if ((e as { outOfCredit?: boolean })?.outOfCredit || looksOutOfCredit(errMsg(e))) {
        await ctx.checkpoint({ cardScan: scan });
        return outOfCreditOutcome(job, deps);
      }
      // AI rate limit: wait and pick up from this chunk.
      if (isRate(e)) {
        await ctx.checkpoint({ cardScan: scan });
        return { type: "retry", error: errMsg(e), rateLimited: true };
      }
      // Asked twice with no usable answer: those photos are marked unchecked (their item gets held for a look).
      answer = null;
    }
    scan = applyCardChunk(scan, chunk, answer);
    if (!(await ctx.checkpoint({ cardScan: scan }))) return { type: "retry", error: "Lost the job lease" };
  }
  if (scan.unread.length === total) {
    // Nothing could be checked: try the whole search again later.
    await ctx.checkpoint({});
    return { type: "retry", error: "Couldn't check the photos for SKU photos." };
  }
  if (scan.markers.length === 0) {
    await ctx.checkpoint({ cardsDone: true, cardScan: scan });
    return null;
  }
  const speed = deps.speedSettings ? await deps.speedSettings(job.user_id).catch(() => parseSpeedSettings(null)) : parseSpeedSettings(null);
  const times = Array.isArray(job.input.times) && job.input.times.length === total
    ? (job.input.times as unknown[]).map((t) => (typeof t === "number" && Number.isFinite(t) ? t : null))
    : null;
  const codes = [...new Set(scan.markers.map((m) => m.code).filter(Boolean))];
  const used = deps.usedSkus && codes.length ? await deps.usedSkus(job.user_id, codes).catch(() => new Set<string>()) : new Set<string>();
  const plan = planCardItems({ total, scan, times, mode: speed.skuCardMode, stats: speed.skuCardStats, learn: speed.groupLearn ?? null, used });
  if (!plan) {
    await ctx.checkpoint({ cardsDone: true, cardScan: scan });
    return null;
  }
  // Every photo goes with its item (the analysis reads the first
  // MAX_ANALYSIS_PHOTOS; the draft keeps them all). An item with more photos
  // than that had no SKU photos inside it (Sel's leather jackets, Dec 14): it
  // is split by look in its own job instead of being analysed as one item.
  const items: NewJob[] = [];
  let lookSplits = 0;
  plan.items.forEach((it, i) => {
    const key = `g${String(i).padStart(4, "0")}`;
    const photoUrls = it.photos.map((idx) => urls[idx]);
    if (it.photos.length > MAX_ANALYSIS_PHOTOS && deps.lookChunk) {
      lookSplits++;
      items.push({
        user_id: job.user_id,
        batch_id: job.batch_id,
        item_key: `${key}-look`,
        kind: "group",
        // The SKU photo closes its item, so the stretch's SKU goes to its LAST garment.
        input: { photoUrls, look: true, keyPrefix: key, ...(it.sku ? { lastSku: it.sku } : {}), ...(it.card !== undefined ? { lastSkuPhoto: urls[it.card] } : {}) },
      });
      return;
    }
    items.push({
      user_id: job.user_id,
      batch_id: job.batch_id,
      item_key: key,
      kind: "analyze",
      input: {
        photoUrls,
        skuCards: true,
        ...(it.sku ? { sku: it.sku } : {}),
        ...(it.card !== undefined ? { skuPhoto: urls[it.card] } : {}),
        ...(it.photos.length > MAX_ANALYSIS_PHOTOS
          ? { checkPhotos: `${it.photos.length} photos in one item: probably several items with no SKU photo between them. Split it before listing.` }
          : it.check ? { checkPhotos: it.check } : {}),
        ...(it.skuNote ? { skuNote: it.skuNote } : {}),
      },
    });
  });
  await deps.store.enqueue(items);
  const held = plan.items.filter((it) => it.check).length;
  return { type: "done", result: { items: plan.items.length, cards: scan.markers.length, held, lookSplits, fixedSkus: plan.fixedSkus, unread: scan.unread.length } };
}

interface LookJobState { answers: (LookAnswer | null)[]; skipped?: string[] }

/**
 * A stretch of photos with no SKU photo inside (more photos than one item
 * can have): split by look, the same rules as the Batch Upload screen's
 * "Split by look", one part per step so the job survives the 60 s limit.
 * Each garment becomes its own analysis, held with a note to check it.
 * Only the last garment keeps the stretch's SKU (its SKU photo closed it).
 */
async function processLookGroup(job: Job, ctx: ProcessorContext, deps: ProcessorDeps, allUrls: string[]): Promise<Outcome> {
  const saved = job.result?.look as LookJobState | undefined;
  // Empty photo files are found once, before the first part, and left out
  // (saved, so a resumed job splits the same photos).
  let skipped: string[] = saved?.skipped ?? [];
  if (!saved && deps.emptyPhotos) {
    const empty = await deps.emptyPhotos(job.user_id, allUrls).catch(() => new Set<string>());
    if (empty.size < allUrls.length) skipped = allUrls.filter((u) => empty.has(u));
  }
  const skip = new Set(skipped);
  const urls = allUrls.filter((u) => !skip.has(u));
  const indices = urls.map((_, i) => i);
  const chunks = lookChunks(indices);
  const state: LookJobState = { answers: saved?.answers?.length === chunks.length ? [...saved.answers] : chunks.map(() => null), ...(skipped.length ? { skipped } : {}) };
  for (let c = 0; c < chunks.length; c++) {
    if (state.answers[c]) continue;
    if (!deps.lookChunk) break;
    if (ctx.deadline - ctx.now() < CHUNK_MS_RESERVE) return { type: "continue", result: { look: state } };
    const usage = await deps.checkAiUsage(job.user_id, 1);
    if (!usage.allowed) return aiLimitOutcome(job, usage, { look: state });
    const chunk = chunks[c];
    try {
      const resolved = await deps.resolveImages(chunk.photos.map((i) => ({ url: urls[i] })), job.user_id);
      const parts: GroupImagePart[] = resolved.map((img) => ({ type: "image_url", image_url: { url: img.url as string } }));
      const a = await deps.lookChunk(deps.apiKey!, parts, chunk.context);
      state.answers[c] = { starts: a.starts, unsure: a.unsure, kinds: a.kinds };
    } catch (e) {
      await ctx.checkpoint({ look: state });
      if ((e as { outOfCredit?: boolean })?.outOfCredit || looksOutOfCredit(errMsg(e))) return outOfCreditOutcome(job, deps);
      return { type: "retry", error: errMsg(e), rateLimited: isRate(e) };
    }
    if (!(await ctx.checkpoint({ look: state }))) return { type: "retry", error: "Lost the job lease" };
  }
  const joined = joinLookAnswers(chunks, state.answers.map((a) => a ?? { starts: [0], unsure: [], kinds: [] }));
  const unsure = new Set(joined.unsure);
  const prefix = typeof job.input.keyPrefix === "string" && job.input.keyPrefix ? job.input.keyPrefix : job.item_key;
  const odd = new Map(joined.odd.map((o) => [o.item, o.why]));
  const lastSku = typeof job.input.lastSku === "string" && job.input.lastSku ? job.input.lastSku : null;
  const items: NewJob[] = joined.items.map((photos, i) => {
    const why = odd.get(i);
    // Doubtful pieces are held ("check the photos"); clean ones only need a SKU.
    const check = why === "many"
      ? `${photos.length} photos: may still be more than one item. Check before listing.`
      : why === "few"
        ? `Only ${photos.length} photo${photos.length === 1 ? "" : "s"}: may belong to the item next to it.`
        : photos.some((p) => unsure.has(p))
          ? "Split by look (no SKU photo here) and the AI wasn't sure where it starts. Check it's one item."
          : null;
    return {
      user_id: job.user_id,
      batch_id: job.batch_id,
      item_key: `${prefix}-${String(i).padStart(2, "0")}`,
      kind: "analyze",
      input: {
        photoUrls: photos.map((p) => urls[p]),
        skuCards: true,
        ...(i === joined.items.length - 1 && job.input.lastSkuPhoto ? { skuPhoto: job.input.lastSkuPhoto } : {}),
        ...(lastSku && i === joined.items.length - 1 ? { sku: lastSku } : { skuNote: "No SKU photo for this item (split by look): add its SKU." }),
        ...(check ? { checkPhotos: check } : {}),
        ...(photos.some((p) => unsure.has(p)) ? { unsurePhotos: photos.filter((p) => unsure.has(p)).map((p) => urls[p]) } : {}),
      },
    };
  });
  await deps.store.enqueue(items);
  return { type: "done", result: { items: items.length, photos: urls.length, unsure: joined.unsure.length, odd: joined.odd.length, ...(skipped.length ? { emptyPhotos: skipped.length } : {}) } };
}

export function makeProcessors(deps: ProcessorDeps): Record<JobKind, Processor> {
  return {
    analyze: (job, ctx) => processAnalyze(job, ctx, deps),
    publish: (job, ctx) => processPublish(job, ctx, deps),
    group: (job, ctx) => processGroup(job, ctx, deps),
    price: (job) => (deps.priceJobs ? processPrice(job, deps.priceJobs) : Promise.resolve<Outcome>({ type: "dead", error: "Price changes aren't set up on the server." })),
  };
}

// ---------- production wiring ----------
export function supabaseDraftWriter(db: SupabaseClient): DraftWriter {
  return {
    async findBySourceJob(jobId, userId) {
      const { data } = await db.from("drafts").select("id").eq("source_job_id", jobId).eq("user_id", userId).maybeSingle();
      return (data?.id as string | undefined) ?? null;
    },
    async insert(jobId, row) {
      let withJob: Record<string, unknown> = { ...row, source_job_id: jobId };
      let { data, error } = await db.from("drafts").insert([withJob]).select("id");
      // Migrations 027/035 not applied yet: save the rest.
      for (let tries = 0; error && tries < 3; tries++) {
        const rest = withoutMissingColumn(withJob, error);
        if (!rest) break;
        withJob = rest;
        ({ data, error } = await db.from("drafts").insert([withJob]).select("id"));
      }
      if (error?.code === "23505") {
        // Another run already made it (unique source_job_id): use that one.
        const again = await db.from("drafts").select("id").eq("source_job_id", jobId).eq("user_id", row.user_id as string).maybeSingle();
        if (again.data?.id) return again.data.id as string;
      }
      if (error) throw new Error(error.message);
      return data![0].id as string;
    },
    async replace(userId, draftId, row) {
      let patch: Record<string, unknown> = { ...row, updated_at: new Date().toISOString() };
      for (const k of REREAD_KEEP) delete patch[k];
      const run = (p: Record<string, unknown>) => db.from("drafts").update(p).eq("id", draftId).eq("user_id", userId).is("ebay_listing_id", null).is("ebay_scheduled_for", null).select("id");
      let { data, error } = await run(patch);
      for (let tries = 0; error && tries < 3; tries++) {
        const rest = withoutMissingColumn(patch, error);
        if (!rest) break;
        patch = rest;
        ({ data, error } = await run(patch));
      }
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },
  };
}

/** Fetches one of OUR stored photos as base64 (for eBay image search). */
export async function fetchOwnPhotoBase64(url: string, userId?: string): Promise<string | undefined> {
  if (isPrivatePhotoRef(url)) {
    if (!userId) return undefined;
    [url] = await externalPhotoUrls([url], OPENAI_URL_TTL_S, userId);
    if (!url) return undefined;
  }
  if (!isOwnPhotoUrl(url)) return undefined;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return undefined;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length > 4_000_000 ? undefined : buf.toString("base64");
}

export function productionDeps(db: SupabaseClient, store: JobStore): ProcessorDeps {
  return {
    apiKey: process.env.OPENAI_API_KEY,
    store,
    drafts: supabaseDraftWriter(db),
    checkAiUsage: checkAndConsumeAiUsage,
    analyze: analyzeAndEnrich,
    resolveImages: (images, userId) => resolveImagesForOpenAI(images, userId),
    emptyPhotos: (userId, urls) => emptyPrivatePhotos(urls, userId),
    price: computePriceSuggestion,
    fetchImageBase64: fetchOwnPhotoBase64,
    ebayConnection: (userId) => ebayConnectionForUser(db, userId),
    batchSession: async (userId, sessionId) => {
      const { data, error } = await db.from("batch_sessions").select("closed_at, heartbeat_at, done_keys, step, serverFinish:state->serverFinish, takenBy:state->>takenBy").eq("id", sessionId).eq("user_id", userId).maybeSingle();
      if (error) return undefined;
      if (!data) return null;
      return { closed: !!data.closed_at, heartbeatAt: (data.heartbeat_at as string | null) ?? null, doneKeys: (data.done_keys as string[] | null) ?? [], step: data.step as string | null, serverFinish: !!data.serverFinish, takenBy: (data.takenBy as string | null) ?? null };
    },
    takeOverBackstop: async (job) => {
      const rest = { ...job.input };
      delete rest.backstop;
      await db.from("listing_jobs").update({ input: { ...rest, tookOver: true } }).eq("id", job.id).eq("user_id", job.user_id);
    },
    phoneArrived: (job, count) => phoneArrived(db, job.user_id, job.batch_id, count, false),
    saveInput: async (job, input) => {
      const { error } = await db.from("listing_jobs").update({ input }).eq("id", job.id).eq("user_id", job.user_id);
      if (error) throw new Error(error.message);
    },
    takeOverBatch: (job, sessionId) => takeOverBatch(db, job, sessionId),
    async publish(ctx, draftId, opts) {
      const res = await publishDraft({ ...ctx, supabase: db }, { draftId, ...(opts?.verifyOnly ? { verifyOnly: true } : {}), ...(opts?.scheduleAt ? { scheduleAt: opts.scheduleAt } : {}) });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    },
    async publishLine(job, draftId) {
      const kinds = job.input.auto === true ? ["publish", "analyze"] : ["publish"];
      const { data, error } = await db.from("listing_jobs").select("id, kind, status, input, run_after")
        .eq("user_id", job.user_id).eq("batch_id", job.batch_id).in("kind", kinds).in("status", ["queued", "running"]).neq("id", job.id).limit(500);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as Array<{ kind: string; status: string; input: Record<string, unknown> | null; run_after: string }>;
      const draftOf = (r: { input: Record<string, unknown> | null }) => (typeof r.input?.draftId === "string" ? r.input.draftId : null);
      const ids = [...new Set([draftId, ...rows.filter((r) => r.kind === "publish").map(draftOf).filter((x): x is string => !!x)])];
      const { data: ds, error: dErr } = await db.from("drafts").select("id, custom_sku").eq("user_id", job.user_id).in("id", ids);
      if (dErr) throw new Error(dErr.message);
      const skuOf = new Map(((ds ?? []) as Array<{ id: string; custom_sku: string | null }>).map((d) => [d.id, d.custom_sku ?? null]));
      const now = Date.now();
      const others: LineEntry[] = rows.map((r) => ({
        sku: r.kind === "publish" ? skuOf.get(draftOf(r) ?? "") ?? null : typeof r.input?.sku === "string" ? r.input.sku : null,
        dueAt: r.status === "running" ? now : Date.parse(r.run_after) || now,
      }));
      return { selfSku: skuOf.get(draftId) ?? null, others };
    },
    groupChunk: groupPhotosCore,
    lookChunk: lookSplitCore,
    detectCards: (apiKey, imageUrls) => detectCardsCore(apiKey, imageUrls, { fingerprint: true, detail: "low", attempts: 2 }),
    async usedSkus(userId, codes) {
      const { data } = await db.from("drafts").select("custom_sku").eq("user_id", userId).in("custom_sku", codes.slice(0, 500));
      return new Set(((data ?? []) as { custom_sku: string | null }[]).map((r) => r.custom_sku).filter((x): x is string => !!x));
    },
    priceJobs: {
      ebayConnection: (userId) => ebayConnectionForUser(db, userId),
      async draftPriceInfo(userId, draftId) {
        const first = await db.from("drafts").select("cost_basis, best_offer_floor, custom_sku").eq("id", draftId).eq("user_id", userId).maybeSingle();
        let row = first.data as { cost_basis?: unknown; best_offer_floor?: unknown; custom_sku?: unknown } | null;
        // Before migration 035 there's no floor column.
        if (first.error) row = (await db.from("drafts").select("cost_basis, custom_sku").eq("id", draftId).eq("user_id", userId).maybeSingle()).data;
        if (!row) return null;
        const n = (v: unknown) => (v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
        return { costBasis: n(row.cost_basis), offerFloor: n(row.best_offer_floor), sku: typeof row.custom_sku === "string" && row.custom_sku ? row.custom_sku : null };
      },
      revisePrice: (connection, listingId, price, sku) => {
        priceConnections.set(connection.userId, connection);
        return priceBatcher.revise(connection.userId, listingId, price, sku);
      },
      reviseFloor: (connection, listingId, floor) => ebayContext.run(connection, () => reviseListingFloor(listingId, floor)),
      afterRaise: (connection, listingId, from, to) => ebayContext.run(connection, () => keepAutoAcceptShare(listingId, from, to)),
      async savePrice(userId, draftId, price, floor) {
        invalidateListings(userId);
        return db.from("drafts").update({ suggested_price: price, ...(floor !== undefined ? { best_offer_floor: floor } : {}) }).eq("id", draftId).eq("user_id", userId);
      },
      async saveFloor(userId, draftId, floor) {
        return db.from("drafts").update({ best_offer_floor: floor }).eq("id", draftId).eq("user_id", userId);
      },
    },
    learnedRules: (userId) => loadLearnedRules(db, userId),
    sellerHistory: (userId) => loadSellerHistory(db, userId),
    titleHints: async (userId) => titleFixesPromptText(await loadTitleFixes(db, userId)) + (await loadSellingWordsPrompt(db, userId)),
    logTiming: (userId, step, ms, detail) => logStepTiming(db, userId, step, ms, detail, "server"),
    speedSettings: async (userId) => {
      const { data, error } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
      return parseSpeedSettings(error ? null : (data as { speed_settings?: unknown } | null)?.speed_settings ?? null);
    },
    ownSummary: async (userId, q) => {
      const connection = await ebayConnectionForUser(db, userId).catch(() => null);
      if (!connection) return null;
      return ownSalesSummary(q, await cachedOwnSales(db, userId, connection));
    },
    houseSummary: (userId, q) => houseInput(db, userId, q),
    creditAlert: (userId) => notify(db, userId, "storage", {
      title: "AI credit ran out",
      body: "OpenAI is out of credit, so new items are waiting. Add credit in OpenAI billing: they'll finish by themselves within 15 minutes.",
      url: "/batch-upload",
    }, { dedup: `ai-credit:${new Date().toISOString().slice(0, 10)}` }),
    duplicates: async (userId, q, excludeId) => {
      const { data, error } = await selectAllRows<DupRow>(() => db.from("drafts").select("id, title, brand, size, photo_hash, ebay_listing_id, sold_at, custom_sku, thumbnail_url").eq("user_id", userId), { maxRows: 20_000 });
      if (error) return 1; // can't check = treat as "maybe" (never auto-list blind)
      return findDuplicates({ title: q.title, brand: q.brand, size: q.size, photoHash: null }, data.map((r) => ({ ...r, photo_hash: r.photo_hash ?? null })), excludeId).length;
    },
    draftState: async (userId, draftId) => {
      const { data } = await db.from("drafts").select("updated_at, ebay_listing_id").eq("user_id", userId).eq("id", draftId).maybeSingle();
      return data ? { updatedAt: (data.updated_at as string) ?? null, listed: !!data.ebay_listing_id } : null;
    },
    shippingPresets: async (userId) => (await presetsWithLearning(db, userId)).settings,
  };
}

// ---------- speed plan: auto-list from the server queue ----------
export function autoListLive(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTO_LIST_ENABLED === "1";
}

type ReadyPayload = { suggestedPrice?: number | null; bestOfferFloor?: number | null };

/** The listing checks shared by Ready and auto-list, on what was just saved. */
function draftChecks(job: Job, analysis: AiResult, payload: ReadyPayload) {
  const photoCount = photoUrlsOf(job.input).length;
  const pc = checkPriceAndFloor(payload.suggestedPrice ?? null, payload.bestOfferFloor ?? null);
  const readiness = getListingReadiness({
    photoCount, title: analysis.suggestedTitle, price: pc.price, bestOfferFloor: payload.bestOfferFloor ?? null, condition: analysis.condition,
    shippingMode: "calculated", missingRequiredSpecifics: analysis.missingRequired, categoryNeedsReview: analysis.categoryNeedsReview,
    categoryIssues: analysis.issues, invalidSpecifics: (analysis as { invalidSpecifics?: Array<{ name: string; value: string }> }).invalidSpecifics,
    // A high-risk brand never auto-lists: the seller confirms it's genuine first.
    brand: analysis.brand ?? null, description: analysis.description ?? null, authenticityChecked: false,
    mixedPhotos: isMixedResult(analysis),
  });
  return { pc, readiness, confidence: withPriceCheck(currentConfidence(analysis, photoCount), pc) };
}

/** The same Ready rule as the batch screen (readyCheck), for the item that was just saved. */
async function serverReady(
  job: Job, draftId: string, analysis: AiResult, payload: ReadyPayload, pricing: AutopilotPrice | null, speed: SpeedSettings | null, sku: string | null, deps: ProcessorDeps,
): Promise<{ ready: boolean; reasons: string[] }> {
  const { pc, readiness, confidence } = draftChecks(job, analysis, payload);
  // A lookup that failed isn't a duplicate: say nothing rather than guess.
  const dups = deps.duplicates ? await deps.duplicates(job.user_id, { title: analysis.suggestedTitle ?? null, brand: analysis.brand ?? null, size: analysis.size ?? null }, draftId).catch(() => 0) : 0;
  const check = readyCheck({
    confidence, blockers: readiness.blockers, priceOk: pc.ok, sellerPriced: false, duplicate: dups > 0, hasSku: !!sku,
    requireSku: skuRequired(speed?.skuCardMode ?? "off", typeof job.input.sku === "string" && !!job.input.sku),
    priceSource: pricing?.priceSource, ownCount: pricing?.ownCount, houseCount: pricing?.houseCount, comparableActiveCount: pricing?.comparableActiveCount, priceWarning: pricing?.priceWarning,
  });
  return { ready: check.ready, reasons: check.reasons.map((x) => x.message) };
}

/**
 * After an analyze job saved its draft: if Sel turned auto-list on (Settings
 * AND AUTO_LIST_ENABLED=1, automations not paused) and the item passes the
 * same gate as the screen, a publish job is queued for 10 minutes from now
 * (Undo = cancel it from Batches / the tray). eBay's own check runs right
 * before publishing.
 */
export async function scheduleAutoList(
  job: Job, draftId: string, analysis: AiResult, payload: { suggestedPrice?: number | null; bestOfferFloor?: number | null; customSku?: string; costBasis?: number | null },
  pricing: AutopilotPrice | null, speed: SpeedSettings, deps: ProcessorDeps,
): Promise<{ scheduled: boolean; reasons: string[] }> {
  if (!speed.autoListReady || !autoListLive(deps.env) || speed.automationsPaused) return { scheduled: false, reasons: ["Auto-list is off"] };
  const { pc, readiness, confidence } = draftChecks(job, analysis, payload);
  const dups = deps.duplicates ? await deps.duplicates(job.user_id, { title: analysis.suggestedTitle ?? null, brand: analysis.brand ?? null, size: analysis.size ?? null }, draftId).catch(() => 1) : 1;
  const gate = autoListGate({
    confidence, blockers: readiness.blockers, priceOk: pc.ok,
    priceSource: pricing?.priceSource, ownCount: pricing?.ownCount, houseCount: pricing?.houseCount, comparableActiveCount: pricing?.comparableActiveCount, priceWarning: pricing?.priceWarning,
    duplicate: dups > 0, ebayCheck: "ok", hasSku: !!payload.customSku, requireSku: job.input.skuCards === true, listedOrListing: false, undone: false,
  });
  if (!gate.ok) return { scheduled: false, reasons: gate.reasons };
  const state = deps.draftState ? await deps.draftState(job.user_id, draftId).catch(() => null) : null;
  await deps.store.enqueue([{
    // Keyed by the DRAFT (as the page's auto-list and Batches expect): before
    // Dec 4 it was the analyze key ("auto-0001"), so Batches never showed
    // "Lists by itself soon" / Undo for it, and a page-scheduled job for the
    // same draft didn't dedupe against it.
    user_id: job.user_id, batch_id: job.batch_id, item_key: `auto-${draftId}`.slice(0, 64), kind: "publish",
    input: { draftId, auto: true, draftUpdatedAt: state?.updatedAt ?? null }, run_after: new Date(Date.now() + AUTO_LIST_DELAY_MS).toISOString(),
  }]);
  return { scheduled: true, reasons: [] };
}

/** null = still fine to auto-list; otherwise why not (the item stays a draft for Sel). */
export async function autoListStillOk(job: Job, draftId: string, deps: ProcessorDeps): Promise<string | null> {
  const speed = deps.speedSettings ? await deps.speedSettings(job.user_id).catch(() => null) : null;
  if (!speed || !speed.autoListReady || speed.automationsPaused || !autoListLive(deps.env)) return "Auto-list was turned off";
  const state = deps.draftState ? await deps.draftState(job.user_id, draftId).catch(() => null) : null;
  if (!state) return "The draft is gone";
  if (state.listed) return "Already listed";
  const was = typeof job.input.draftUpdatedAt === "string" ? job.input.draftUpdatedAt : null;
  if (was && state.updatedAt && state.updatedAt !== was) return "You edited it — left for you to list";
  return null;
}
