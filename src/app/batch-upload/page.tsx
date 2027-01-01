"use client";

import { highRiskBrand } from "@/lib/brand-watch";
import CurrencyInput from "@/components/CurrencyInput";
import PriceFloorFields from "@/components/PriceFloorFields";
import StoreIntroHint from "@/components/StoreIntroHint";
import { checkPriceAndFloor, defaultFloorFor, moneyText, withPriceCheck } from "@/lib/offer-floor";
import { confirmAction } from "@/lib/confirm";
import { takePendingPhotos } from "@/lib/pending-photos";
import { groupingNoticeLines } from "@/lib/grouping-repair";
import { buildGroupsFromDividers, countMarkedItems } from "@/lib/manual-dividers";
import { readCaptureTimeMs } from "@/lib/exif-time";
import { captureOrder } from "@/lib/capture-order";
import { isScreenshotFile } from "@/lib/screenshot-detect";
import { reportClientError } from "@/lib/report-error";
import { planTimeGroups, resolveTimeGroups, sameItemFromAiGroups } from "@/lib/time-grouping";
import BatchCamera, { type CapturedShot } from "@/components/BatchCamera";
import ReviewQueue from "@/components/ReviewQueue";
import { ebayCheckDraft } from "@/lib/ebay-check-client";
import type { Decisions, ProofPhoto, ReviewItem } from "@/lib/review-queue";
import { quickQuestions, type QuickKey, type QuickResult } from "@/lib/quick-questions";
import { kidsMismatch, kidsReason, kidsTag, kidsTitle, plainKidsSize } from "@/lib/kids-tag";
import QuickAnswers from "@/components/QuickAnswers";
import { shouldOpenReview } from "@/lib/review-queue";
import { eraHintOf } from "@/lib/era";
import { rareReason } from "@/lib/rare-check";
import { fetchEraPrice } from "@/lib/era-price";
import { applyQuickFacts, invalidAfter, sizeChoices, tagPhotoNumbers, type QuickFacts } from "@/lib/quick-facts";
import PhotoDropZone from "@/components/PhotoDropZone";
import PhotoPickerInput from "@/components/PhotoPickerInput";
import IntakeProgress from "@/components/IntakeProgress";
import { createIntakeStore, createNumberer, describeFiles, PICK_TIP } from "@/lib/photo-intake";
import PhotoViewer from "@/components/PhotoViewer";
import { getPublishQueue } from "@/lib/publish-queue";
import { createLanePacer, createLimiter, mapLimit, retry } from "@/lib/concurrency";
import { MAX_ANALYSIS_PHOTOS } from "@/lib/photo-plan";
import { retryDelayMs } from "@/lib/backoff";
import { fmtMs, newTimings, recordItemServer, recordSpan, summarize as summarizeTimings, timed, type BatchTimings, type ItemServerTiming } from "@/lib/batch-timings";
import BatchTimingsPanel, { type PublishSpan } from "@/components/BatchTimingsPanel";
import { beaconEnqueue, cancelBatch as cancelServerBatch, enqueueBackstops, enqueueGroup, enqueueGroupBackstop, enqueueItems, fetchBatches, publishReady } from "@/lib/jobs/client";
import { CREDIT_PROBE_MS, looksOutOfCredit, OUT_OF_CREDIT_MESSAGE } from "@/lib/ai-credit";
import { CreditNote } from "@/components/CreditNote";
import { fallbackToServerCopy, repairDeadPhotos } from "@/lib/photo-blob-check";
import { withTimeout, isNetworkFailure } from "@/lib/with-timeout";
import { BLANK_JPEG_B64, boundedImage, cardSearchLine, numberItems, DEAD_SIGNAL_PIECES, QUICK_PIECE_MS, SLOW_SEARCH_MS, smallPieces } from "@/lib/card-search";
import NumberItemsCard from "@/components/NumberItemsCard";
import { completeRequired } from "@/lib/complete-required";
import { doneKeysOf, fromServerSnapshot, leftoverPhotos, photoIdOf, HEARTBEAT_EVERY_MS, itemKey, pickNewer, toServerSnapshot, type SessionSnapshot } from "@/lib/batch-session";
import { handoffAllListed } from "@/lib/finished-handoff";
import { closeSession, createSessionSync, fetchLatestSession, fetchSessionById, fetchTakenOver, type FilledUrls, type SessionPayload, type TakenOver } from "@/lib/batch-session-client";
import { draftSaveId } from "@/lib/draft-save-id";
import { alreadyPicked, leaveStatus } from "@/lib/safe-to-leave";
import { handoffMessage, itemsToHandOff } from "@/lib/handoff";
import { splitHaulCost } from "@/lib/hauls";
import { cardFor, finishedGroups, groupKey } from "@/lib/camera-session";
import { useState, useRef, useEffect, useCallback, useMemo, type ReactNode, Fragment } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  CloudUpload,
  Camera,
  Loader2,
  Sparkles,
  Plus,
  Upload,
  RotateCw,
  Check,
  X,
  Trash2,
  CheckSquare,
  Square,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowUpToLine,
  Scissors,
  SquarePlus,
  AlertTriangle,
  Layers,
  Download,
  CalendarClock,
  RefreshCw,
  MoreHorizontal,
  Crop,
} from "lucide-react";
import { DRAFTS_WAITING_KEY, formatScheduled } from "@/lib/schedule-time";
import BatchDoneCard from "@/components/BatchDoneCard";
import { batchDoneSummary } from "@/lib/batch-done";
import { getPriceSuggestion, Condition, PriceSuggestion } from "@/lib/pricing";
import { dataUrlToBlob, holdPhotoUploads, uploadThumbnail, whenUploadsAllowed } from "@/lib/storage";
import { apiFetch } from "@/lib/api";
import { AiResult as BaseAiResult, formatMeasurements, storedSpecificsFrom, currentConfidence, isMixedResult } from "@/lib/ai-result";
import SpecificsEditor from "@/components/SpecificsEditor";
import ConfidenceBadge from "@/components/ConfidenceBadge";
import { matchStoreCategoryByKeyword, storeCategoryConflict, StoreCategoryLite } from "@/lib/store-category-match";
import { estimateIsHeavy, estimateShipping, type ShippingMode } from "@/lib/shipping";
import AIDisclaimer from "@/components/AIDisclaimer";
import { useAiUsageWarning } from "@/lib/use-ai-usage-warning";
import { getListingReadiness } from "@/lib/listing-readiness";
import { aspectProblems, parseEbayFieldErrors, problemAspectNames } from "@/lib/listing-problems";
import { listingProblem, type ListingProblem } from "@/lib/listing-problem-fix";
import { effectiveMode, strictDefs } from "@/lib/size-mapping";
import { isCardLocked, sameGroups, statusAfterEdit, statusAfterListFailure } from "@/lib/batch-card-state";
import { handoffCard, type HandoffCard } from "@/lib/handoff-card";
import { joinLookAnswers, lookChunkKey, lookChunks, retryableLookError, type LookAnswer, type LookResult } from "@/lib/look-split";
import { Z } from "@/lib/z-layers";
import { makeMainPhoto, moveInside, removePicked, togglePick } from "@/lib/card-photo-select";
import { makeCover, moveTo, moveWithin, newItemFrom, pickRange, pickRest, putBack, skuMaps, splitBefore, takeOff, type ReviewLayout } from "@/lib/review-select";
import { createLeftBatch, leftBatch, type LeftBatch } from "@/lib/left-batch";
import { keepAwake } from "@/lib/keep-awake";
import { checkRecovery, clearBatchRecovery, loadBatchRecovery, saveBatchRecovery, type DraftServerStatus } from "@/lib/batch-recovery";
import { afterListedOnEbay } from "@/lib/listed-local";
import { isOnline, offlineMessage, photosNeedingUpload } from "@/lib/offline-queue";
import { fitInline, fitsInline, INLINE_BUDGET, INLINE_BUDGET_SMALL } from "@/lib/inline-photos";
import TitleCounter from "@/components/TitleCounter";
import { reportSession, reportTiming } from "@/lib/timing-report";
import { carryAutoFix, correctedFields, isTapKind, lastWasScroll, newSession, recordInteraction, recordItemDone, reviewSnapshot, summarizeSession, type ItemSnapshot, type ReviewField, type SessionState, type SessionStep, type TapKind } from "@/lib/session-metrics";
import { PackageFieldsRow, useShippingPresets } from "@/components/ShippingPresets";
import { fillFromPreset, packageOverrideFor, presetFor, weightLooksOff } from "@/lib/shipping-presets";
import { aiCoverIndex, coverCropRect, parseCoverBox, pickCover, withCoverFirst, type CoverBox } from "@/lib/photo-enhance";
import { blobToBase64, cropPhotoBlob, processPhoto } from "@/lib/photo-pipeline-client";
import CropSheet from "@/components/CropSheet";
import { DECODE_CONCURRENCY, photoKey } from "@/lib/photo-pipeline";
import { duplicateMessage, STRONG_DUPLICATE, type DupMatch } from "@/lib/duplicates";
import { SKU_CLASH_TEXT } from "@/lib/sku-holder";
import { buildSkuGroups, inferCardPosition, skuSplitNotice, type Marker } from "@/lib/sku-markers";
import { type Fingerprint } from "@/lib/photo-fingerprint";
import { suspectText, type Suspect } from "@/lib/split-check";
import { missingCode, NO_MARKERS_MESSAGE, openTail, splitAtFoundMarker, strictSuspects } from "@/lib/strict-marker-grouping";
import { solveSkuRun, shiftFrom, suggestSkus } from "@/lib/sku-run";
import { inSkuOrder, staggeredTimes, waitingFor } from "@/lib/sku-order";
import { NO_SKU_MESSAGE, skuRequired } from "@/lib/sku-assign";
import { confirmSkuIfLive } from "@/lib/sku-confirm-client";
import { applyTemplateSpecifics, defaultCostFor, floorPercentFor, parseSpeedSettings, SPEED_DEFAULTS, templateFor, type SpeedSettings } from "@/lib/speed-settings";
import { floorFromPercent, type AutopilotPrice } from "@/lib/price-autopilot";
import { autoListGate, countdown, readyCheck, withReadyCheck } from "@/lib/auto-list";
import { AUTO_LIST_DELAY_MS } from "@/lib/speed-settings";
import { parseMoneyText } from "@/lib/offer-floor";
import { trackServerPublish, type ServerPublishState } from "@/lib/server-publish-track";
import { rememberParkedBatch } from "@/lib/parked-batch";
import LotIdeasCard, { isLotIdeaDismissed, type LotIdeaView } from "@/components/LotIdeasCard";
import { suggestLots } from "@/lib/lots";

interface SlotImage {
  /**
   * Legacy base64 (recovered batches from before the speed plan). New photos
   * keep only `blob` (speed plan P1-5: no base64 copies in memory).
   */
  data?: string;
  mediaType: string;
  /** What <img> shows: a blob: URL for new photos (data: URL for legacy ones). */
  previewUrl: string;
  /** The listing-size JPEG (<= 1600 px), uploaded as-is. */
  blob?: Blob;
  /** Auto photo fix: the untouched photo as a Blob (uploaded once, "Use original"). */
  originalBlob?: Blob;
  /** Storage URL once the background upload finishes (also kept across a recovered session). */
  url?: string;
  /** When it was taken: EXIF camera time (ms, camera clock) or the in-app camera's clock. */
  takenAt?: number | null;
  /** The file's own modified time -- only used when no photo in the batch has a camera time. */
  fileTime?: number | null;
  /** Auto photo fix (release/v3): the untouched photo when this one was fixed; kept and uploaded too. */
  original?: string;
  /** Cover score 0-1 (best front shot goes first) and perceptual hash (duplicate catcher). */
  coverScore?: number;
  hash?: string | null;
  /** This photo's own id in every copy of the batch, and its original file's size (spots the same photo picked again). */
  pid?: string;
  srcSize?: number;
  /** Small copy made once when the photo was prepared (grid + grouping). */
  thumbBlob?: Blob;
  thumbUrl?: string;
  /** The main photo was trimmed to the item (autoCropCover); the uncropped one is the original. */
  autoCropped?: boolean;
  /** Before any crop (auto-fix kept): the Crop screen starts from this, so a crop can be widened again. */
  uncropped?: Blob;
}

/** One photo for the price lookup: a small base64 copy, or the uploaded photo's link. */
type PriceSearchPhoto = { image: string } | { imageUrl: string };

/** What to upload for a photo: its Blob (new) or its data URL (legacy/recovered). */
function uploadSource(p: SlotImage): Blob | string {
  return p.blob ?? p.previewUrl;
}

/** Base64 for an inline AI request (only when the photo isn't uploaded yet). */
async function photoBase64(p: SlotImage | undefined): Promise<string | null> {
  if (!p) return null;
  if (p.data) return p.data;
  if (p.blob) return blobToBase64(p.blob).catch(() => null);
  return null;
}

/** Back to a data URL for uploading (blob URLs don't survive a reload: then this throws and the original is skipped). */
async function fromBlobUrl(u: string): Promise<string> {
  if (!u.startsWith("blob:")) return u;
  const blob = await (await fetch(u)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error("original photo is no longer available"));
    r.readAsDataURL(blob);
  });
}

/** Best front shot first in every auto-made group (keeps the seller's first photo unless clearly worse). */
function withCovers(groups: number[][], photos: SlotImage[]): number[][] {
  return groups.map((g) => withCoverFirst(g, pickCover(g.map((i) => photos[i]?.coverScore ?? null))));
}

// Times to group by: camera times when every photo has one; file times when
// none do (Android often keeps the shot time there); mixed -> none (the two
// clocks can differ by the time-zone offset).
function groupingTimes(photos: SlotImage[]): Array<number | null> | null {
  if (photos.length === 0) return null;
  if (photos.every((p) => typeof p.takenAt === "number")) return photos.map((p) => p.takenAt as number);
  if (photos.every((p) => typeof p.takenAt !== "number" && typeof p.fileTime === "number")) return photos.map((p) => p.fileTime as number);
  return null;
}

// batch-upload additionally tracks a live pricing suggestion and a
// per-item error string on top of the shared AI analysis fields.
interface AiResult extends BaseAiResult {
  pricing?: PriceSuggestion;
  /** The price the server saved for an item it finished: Listflow's, not typed by the seller. */
  serverPrice?: string;
  error?: string;
  // Set on the placeholder rows handleAnalyzeBatch fills `results` with
  // before an item has actually been analyzed, so its card can show a
  // live "still analyzing" state instead of blank fields the instant the
  // results screen appears.
  pending?: boolean;
  /** analyze-batch: OpenAI said "slow down" -- safe to retry after a pause. */
  rateLimited?: boolean;
  /** analyze-batch: server-side timing breakdown for this item. */
  timings?: ItemServerTiming;
  /** Values eBay won't take for list-only specifics (Size "9"), from SpecificsEditor. */
  invalidSpecifics?: Array<{ name: string; value: string }>;
  /** Learn my fixes: values changed from the AI's answer because of the seller's own repeated edits. */
  learnedFixes?: Array<{ field: string; from: string; to: string }>;
}

interface Thumbnail {
  data: string;
  mediaType: string;
}

type Step = "upload" | "grouping" | "review" | "results";
type SaveStatus = "idle" | "saving" | "saved" | "auto" | "error";
// "auto" marks an item that has a real draft row in the database but
// hasn't been explicitly confirmed by the seller yet — see the
// auto-save effect below handleSaveDraft. It behaves like "idle" for
// every "still needs a save" computation (it is not locked/disabled,
// it still counts toward "unsaved"), and only the explicit "saved"
// value locks the review fields.

const CONDITIONS: Condition[] = [
  "New with tags",
  "New without tags",
  "Excellent used",
  "Good - minor flaws",
  "Fair - notable flaws",
];

const THUMB_DIMENSION = 256;
const THUMB_QUALITY = 0.5;
// Was 100 -- too tight for the app's own "list 40 items in a session"
// goal once you do the math: 40 items x even a modest 3 real photos each
// is 120, past the old cap before a seller could even finish uploading.
// The item-divider marker photos (see buildGroupsFromMarkers/
// buildGroupsFromManualDividers above) make this worse, not better -- a
// marker adds one more photo per item on top of the real ones. Raised to
// 200 (40 items x up to 5 photos each, comfortable headroom past
// MAX_PHOTOS_PER_ITEM below). Nothing downstream needed to change to
// support this: grouping/analysis/save/listing were already chunked or
// concurrency-pooled rather than looping the whole batch in one shot --
// see LARGE_BATCH_NOTICE_THRESHOLD below for the one real user-facing
// consequence of a bigger batch (it takes longer, not that it breaks).
// Volume Phase 1: raised 200 -> 500 so a full day (~450 photos) fits in one
// batch. Compression, uploads and grouping thumbnails all run through a
// small worker pool (COMPRESS_CONCURRENCY / UPLOAD_CONCURRENCY) instead of
// all at once, so a big pick doesn't spike phone memory.
const MAX_PHOTOS = 500;
/**
 * Bigger batches let go of a photo's full-size picture once it's uploaded
 * (Dec 23, 2026): 500 photos kept ~550 MB in memory, enough for iPhone Safari
 * to restart the page. The small copy stays; the full one is the server copy.
 */
const KEEP_FULL_PHOTOS_MAX = 150;
const REMOVED_ELSEWHERE = "This item was deleted on another device, so it wasn't saved again. Restore it from the Recycle bin if you still need it.";
const COMPRESS_CONCURRENCY = DECODE_CONCURRENCY;
/** Picked files looked at together (screenshot check + time taken; no decoding). */
const PICK_READ_CONCURRENCY = 6;
const UPLOAD_CONCURRENCY = 4;
const UPLOAD_CONCURRENCY_FAST = 6;
// Photos sent inline (base64) when an item's uploads haven't finished or
// failed. Uploaded photos go by URL, and every photo of an item (up to
// MAX_ANALYSIS_PHOTOS) is analyzed -- tag/front shots at full detail.
const MAX_PHOTOS_PER_ITEM = 6;
// How long analysis waits for a photo's background upload before falling
// back to sending it inline.
const UPLOAD_WAIT_MS = 20_000;
// Items analyzed at once (was 3). analyze-batch backs off on OpenAI rate
// limits, and the page retries a rate-limited item up to twice more.
// Dec 22: 6 -> 9. On Dec 19 the phone and the server queue read ~12 at once
// with normal times and no refusals.
const ANALYSIS_CONCURRENCY = 9;
/** Retry all failed: lanes at once (kept under the analysis lanes for rate limits). */
const RETRY_CONCURRENCY = 3;
/** Group review still for this long -> analysis starts in the background. */
const REVIEW_PREANALYZE_DELAY_MS = 2000;
/** Groups analysed early while you check them (the rest wait for Analyze). */
const REVIEW_PREANALYZE_MAX = 4;
/** Review edits are written to the draft this long after the last change. */
const EDIT_SYNC_MS = 2000;
/** Background saves that keep failing stop after this many tries (Retry still works). */
const SAVE_RETRY_LIMIT = 5;
/** Price lookups at once (eBay Browse API limits). */
const PRICING_CONCURRENCY = 3;
const ANALYSIS_RATE_LIMIT_RETRIES = 2;
// One item's AI answer takes ~25 s for 14 photos; past this the phone gives
// up on that try (weak signal drops replies) and tries again by itself.
const ANALYZE_TIMEOUT_MS = 75_000;
const ANALYZE_NETWORK_RETRIES = 2;
const STALE_NET_ERROR = /^(No connection|No answer from the server|The answer took too long)/i;
const GROUPING_CHUNK_SIZE = 15;
/** One SKU-card search part (~1 MB) gives up after this, then goes in small pieces (weak signal). */
const DIVIDER_CHUNK_TIMEOUT_MS = 40_000;
/** The search never holds the full photo uploads back longer than this. */
const CARD_SEARCH_HOLD_MS = 10 * 60_000;
/** A sharper copy for the card search that takes longer than this uses the small one. */
const MARKER_THUMB_TIMEOUT_MS = 8_000;
// An item this big (or bigger than the first-24 analysis cap) offers "Split by look".
const LOOK_SPLIT_MIN = 16;
/** Card search image size: big enough to read a SKU written on a poly bag (Dec 13). */
const MARKER_SEARCH_DIM = 512;
// Past this many photos, AI grouping alone needs 5+ sequential chunks
// (see DELAY_BETWEEN_CHUNKS_MS below) even before analysis starts -- long
// enough that a seller deserves a heads-up before they tap "Group photos"
// and watch a progress bar for a while, instead of just finding out.
// Manual/auto-detected dividers skip AI grouping entirely regardless of
// batch size, so this is purely about setting expectations, never a
// block.
const LARGE_BATCH_NOTICE_THRESHOLD = 60;
// Was 1500ms — purely a defensive buffer against OpenAI's per-minute
// rate limit between grouping chunks. The server already detects a real
// 429 and backs off on its own (RATE_LIMIT_DELAY_MS in
// /api/group-photos), so this only needs to be a light pace-setter, not
// a second safety net — a big batch (60-100 photos, 4-6 chunks) used to
// lose 6-9 extra seconds here for no benefit on a run that never got
// rate-limited.
const DELAY_BETWEEN_CHUNKS_MS = 300;

// Kept in sync with AI_USAGE_LIMIT_MESSAGE in src/lib/ai-usage.ts. Used
// only to recognize a cap-triggered item failure in handleAnalyzeBatch
// below (so one clear banner can summarize a batch that ran into the cap,
// instead of the same message just repeating on every affected item's
// card) -- not imported directly from ai-usage.ts so this client bundle
// doesn't pull in that file's server-only Supabase service-role client.
const AI_CAP_MESSAGE = "You've reached this month's AI usage limit. It resets on the 1st.";
// Daily safety limit (src/lib/ai-usage.ts AI_DAILY_LIMIT_MESSAGE).
const isDailyCap = (m?: string) => !!m && m.startsWith("You've reached today's AI safety limit");
const isAiCap = (m?: string) => m === AI_CAP_MESSAGE || isDailyCap(m);

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// A photo switched to its server copy (iPhone dead-Blob repair) has an https
// previewUrl. Drawing that straight onto a canvas "taints" it and Safari's
// toDataURL throws "The operation is insecure" (Dec 12, 2026 crash), which
// left grouping hanging. Fetch it into a local Blob first instead.
async function resizeFromDataUrl(
  dataUrl: string,
  maxDim: number,
  quality: number
): Promise<{ dataUrl: string; mediaType: string }> {
  // Server copies are "/api/photos/..." links that redirect to the storage
  // host: drawn straight, they taint the canvas too (Dec 14: "The operation
  // is insecure." on Sel's reopened batch). Only blob:/data: are drawn as-is.
  if (!/^(blob|data):/i.test(dataUrl)) {
    const res = await fetch(dataUrl, { mode: "cors", cache: "force-cache" }).catch(() => null);
    if (!res || !res.ok) throw new Error("Couldn't load a photo. Check your connection and try again.");
    const local = URL.createObjectURL(await res.blob());
    try {
      return await resizeLocal(local, maxDim, quality);
    } finally {
      URL.revokeObjectURL(local);
    }
  }
  return resizeLocal(dataUrl, maxDim, quality);
}

function resizeLocal(
  dataUrl: string,
  maxDim: number,
  quality: number
): Promise<{ dataUrl: string; mediaType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;

      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Could not get canvas context"));
        return;
      }
      try {
        ctx.drawImage(img, 0, 0, width, height);
        resolve({ dataUrl: canvas.toDataURL("image/jpeg", quality), mediaType: "image/jpeg" });
      } catch (e) {
        // Never show Safari's raw "The operation is insecure." (SecurityError).
        reject(new Error(e instanceof Error && e.name !== "SecurityError" && !/insecure/i.test(e.message) ? e.message : "Couldn't read a photo on this phone. Try again."));
      } finally {
        canvas.width = 0; // free it right away (iPhone memory)
      }
    };
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = dataUrl;
  });
}

export default function BatchUploadPage() {
  const router = useRouter();
  const shippingPresets = useShippingPresets();
  const [step, setStep] = useState<Step>("upload");
  const [photos, setPhotos] = useState<SlotImage[]>([]);

  // Auto photo fix setting (release/v3). ON unless switched off in Settings.
  const photoFixOn = useRef(true);
  // Blob preview URLs made for this batch: revoked when the batch is cleared
  // (each one keeps its photo alive in memory until then).
  const previewUrls = useRef<Set<string>>(new Set());
  function trackUrl(u: string): string {
    previewUrls.current.add(u);
    return u;
  }
  function revokePreviews() {
    for (const u of previewUrls.current) {
      try { URL.revokeObjectURL(u); } catch { /* already gone */ }
    }
    previewUrls.current = new Set();
  }
  // Leaving the page (Done for now, Drafts, Home...) frees every photo preview,
  // so a second big batch in the same tab doesn't make iPhone Safari reload.
  useEffect(() => () => {
    for (const u of previewUrls.current) {
      try { URL.revokeObjectURL(u); } catch { /* already gone */ }
    }
    previewUrls.current = new Set();
  }, []);
  // Stable storage names per batch (a retried upload reuses its file name).
  const batchKey = useRef(Date.now().toString(36));
  useEffect(() => {
    fetch("/api/settings/v3")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j?.settings?.photoEnhance) photoFixOn.current = j.settings.photoEnhance.enabled !== false; })
      .catch(() => {});
  }, []);
  // Offline capture (Phase 3): photos taken without signal upload later.
  const [online, setOnline] = useState(true);
  const photosForRetry = useRef<SlotImage[]>([]);
  useEffect(() => { photosForRetry.current = photos; }, [photos]);
  const [groups, setGroups] = useState<number[][]>([]);
  // Latest groups for async work started before React re-renders (auto-start).
  const groupsRef = useRef<number[][]>([]);
  useEffect(() => { groupsRef.current = groups; }, [groups]);
  // SKU read from each item's card, by photo (survives merges/reorders in review).
  const skuByPhoto = useRef<Record<number, string>>({});
  // Which end of an item its SKU card was on (decides who keeps the SKU when an item is split).
  const cardPosRef = useRef<"first" | "last">("last");
  // Last SKU-card search (which photos, what it found), so a second Group tap doesn't repeat it.
  const markerSearch = useRef<{ key: string; markers: { index: number; code: string }[]; prints: Array<Fingerprint | null>; unread: number[] } | null>(null);
  // SKU card per card photo: what was read, what the run says it should be (advisor plan, Dec 12).
  const [skuCardInfo, setSkuCardInfo] = useState<Record<number, { read: string; expected?: string; changed?: boolean; doubtful?: boolean }>>({});
  const [skuShift, setSkuShift] = useState<{ at: number; items: Array<{ group: number; to: string }> } | null>(null);
  const [skuCardOpen, setSkuCardOpen] = useState<number | null>(null);
  // Full-screen photo viewer (tap any photo).
  const [viewer, setViewer] = useState<{ photos: string[]; index: number } | null>(null);
  const [cropTarget, setCropTarget] = useState<{ idx: number; source: Blob; current: Blob | undefined; box: CoverBox | null } | null>(null);
  /** A photo is open full screen: its picture isn't swapped underneath it. */
  const lookingAtPhoto = useRef(false);
  useEffect(() => { lookingAtPhoto.current = !!viewer || !!cropTarget; }, [viewer, cropTarget]);
  const openViewer = (list: string[], index: number) => { if (list.length) setViewer({ photos: list, index: Math.max(0, Math.min(index, list.length - 1)) }); };
  // Non-blocking "check these" notes from grouping (photos the AI skipped
  // and the server auto-placed). Cleared when a new batch is grouped.
  const [groupingNotices, setGroupingNotices] = useState<string[]>([]);
  const [autoPlacedPhotos, setAutoPlacedPhotos] = useState<Set<number>>(new Set());
  // Split self-check (src/lib/split-check.ts): spots that don't fit how the batch was shot.
  const [splitSuspects, setSplitSuspects] = useState<Array<Suspect & { id: number; text: string; ai?: "different" | "same" }>>([]);
  const [results, setResults] = useState<AiResult[]>([]);
  const [retrying, setRetrying] = useState<Record<number, boolean>>({});
  const [retryingPricing, setRetryingPricing] = useState<Record<number, boolean>>({});
  const [saveStatus, setSaveStatus] = useState<Record<number, SaveStatus>>({});
  // Items sent with a schedule (ISO time eBay puts them live).
  const [scheduledFor, setScheduledFor] = useState<Record<number, string>>({});
  const [saveErrors, setSaveErrors] = useState<Record<number, string>>({});
  const saveFailure = useRef<Record<number, string>>({});
  const [photoUploadWarnings, setPhotoUploadWarnings] = useState<Record<number, string>>({});
  // SKU already on another item (a misread SKU card): saved without it, said on the card.
  const [skuNotes, setSkuNotes] = useState<Record<number, string>>({});
  const [redoNotes, setRedoNotes] = useState<Record<number, string>>({});
  const [savingAll, setSavingAll] = useState(false);
  const [draftIds, setDraftIds] = useState<Record<number, string>>({});
  // SKUs the seller said yes to although another live eBay listing has them.
  const skuLiveOkRef = useRef<Record<number, string>>({});
  // Confirmed, but the draft row couldn't take the SKU: it goes on the eBay
  // listing all the same (sent with the List request).
  const skuNotSaved = useRef<Record<number, boolean>>({});
  /** Pop-up when the SKU is already on a live eBay listing. false = the seller will type another. */
  async function askSkuLive(i: number, sku: string): Promise<boolean> {
    const s = sku.trim();
    if (!s) return true;
    const ans = await confirmSkuIfLive(s, draftIds[i] ?? null);
    if (ans === "accepted") {
      skuLiveOkRef.current[i] = s;
      // A save that ran while the question was open may have dropped the
      // number: the seller's yes puts it back.
      setCustomSkus((prev) => {
        if (prev[i]) return prev;
        queueMicrotask(() => markEdited(i));
        return { ...prev, [i]: s };
      });
      setSkuNotes((n) => { if (!(i in n)) return n; const c = { ...n }; delete c[i]; return c; });
      return true;
    }
    if (ans === "change") {
      setCustomSkus((prev) => (prev[i] === s ? { ...prev, [i]: "" } : prev));
      setExpandedCards((prev) => ({ ...prev, [i]: true }));
      setListErrors((prev) => ({ ...prev, [i]: `Type the right SKU for this item (${s} is on another live listing).` }));
      return false;
    }
    return true;
  }
  const [listStatus, setListStatus] = useState<Record<number, "idle" | "saving" | "listing" | "listed" | "error">>({});
  const [listErrors, setListErrors] = useState<Record<number, string>>({});
  // One List tap waits for the lower SKUs still open in this batch (Sel, Dec 16):
  // index -> the SKU it waits for. "List now anyway" skips the wait.
  const [heldInOrder, setHeldInOrder] = useState<Record<number, string>>({});
  const releasingInOrder = useRef(new Set<number>());
  // Duplicate catcher (release/v3): possible matches already in Listflow, per card; "List anyway" dismisses.
  const [dupMatches, setDupMatches] = useState<Record<number, DupMatch[]>>({});
  const [dupDismissed, setDupDismissed] = useState<Record<number, boolean>>({});
  // The AI saw more than one item in a card's photos: listing waits until the
  // photos are fixed (Redo) or the seller says they're all one item.
  // "They're all one item" is kept ON the result (mixedOk): card edits copy
  // it along, a Redo replaces the result and asks again.
  const mixedFor = (i: number) => {
    const r = results[i];
    return isMixedResult(r) && !r!.mixedOk;
  };
  // Changes grouping made by itself (Dec 12 rules), with one-tap Undo.
  const [autoFixes, setAutoFixes] = useState<{ texts: string[]; after: number[][]; undo: () => void } | null>(null);
  const dupChecked = useRef<Record<number, string>>({});
  useEffect(() => {
    // Waits for a 1 s pause so typing a title doesn't send a check per letter.
    const t = window.setTimeout(() => results.forEach((r, i) => {
      if (!r?.suggestedTitle) return;
      const cover = groups[i]?.[0];
      const hash = cover !== undefined ? photosForRetry.current[cover]?.hash ?? null : null;
      const key = `${r.suggestedTitle}|${r.brand ?? ""}|${r.size ?? ""}|${hash ?? ""}|${draftIds[i] ?? ""}`;
      if (dupChecked.current[i] === key) return;
      dupChecked.current[i] = key;
      fetch("/api/drafts/duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: r.suggestedTitle, brand: r.brand, size: r.size, photoHash: hash, excludeId: draftIds[i] ?? null }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((j: { matches?: DupMatch[] } | null) => {
          if (dupChecked.current[i] !== key) return;
          setDupMatches((p) => ({ ...p, [i]: j?.matches ?? [] }));
        })
        .catch(() => {});
    }), 1000);
    return () => window.clearTimeout(t);
  }, [results, groups, draftIds]);
  const [listMissingAspects, setListMissingAspects] = useState<Record<number, string[]>>({});
  const [listStoreCategoryWarnings, setListStoreCategoryWarnings] = useState<Record<number, string>>({});
  // Aspect names eBay complained about on the last List/Check attempt
  // (parsed from its error), so the card outlines that exact field.
  const [listFieldErrors, setListFieldErrors] = useState<Record<number, string[]>>({});
  // "Check with eBay" (VerifyAddFixedPriceItem, nothing is listed).
  const [checkStatus, setCheckStatus] = useState<Record<number, { state: "checking" | "ok" | "error"; message?: string }>>({});
  // Public eBay item URL per listed item, straight from /api/ebay/list's
  // existing `url` field — lets the "eBay wants these fields" warning below
  // link directly to that specific listing instead of leaving the seller to
  // go find it themselves. (Same pattern the old single-item page used.)
  const [listedUrls, setListedUrls] = useState<Record<number, string>>({});
  const [needsEbayConnect, setNeedsEbayConnect] = useState(false);
  const [needsEbayReconnect, setNeedsEbayReconnect] = useState(false);
  // Price + Best Offer floor as the seller typed them. Absent = the AI's
  // suggestion (see priceTextFor/floorTextFor), so untouched items follow
  // live pricing when it arrives.
  const [customPrices, setCustomPrices] = useState<Record<number, string>>({});
  const [customFloors, setCustomFloors] = useState<Record<number, string>>({});
  // cost_basis per item -- what the seller paid, optional (migration 017, src/lib/profit.ts)
  const [costs, setCosts] = useState<Record<number, string>>({});
  const [customSkus, setCustomSkus] = useState<Record<number, string>>({});
  const [heavyItems, setHeavyItems] = useState<Record<number, boolean>>({});
  // Calculated shipping only (Nov 15, 2026): every item uses this.
  const [defaultShippingMode, setDefaultShippingMode] = useState<ShippingMode>("calculated");
  const [listingAll, setListingAll] = useState(false);
  const [batchPaused, setBatchPaused] = useState(false);
  const [batchCancelled, setBatchCancelled] = useState(false);
  // Recovered batch banner: how many items are still to list (0 = none shown).
  const [recoveredBatch, setRecoveredBatch] = useState<number | false>(false);
  // Items on eBay, readable synchronously by saves/auto-saves (state can lag a render).
  const listedRef = useRef<Record<number, true>>({});
  // Recovered items whose draft was deleted on another device: never saved again.
  const removedRef = useRef<Record<number, true>>({});
  const recoveryHydrated = useRef(false);
  const recoveryWriteTimer = useRef<number | null>(null);
  // No work lost (Dec 2026): this batch's server copy (batch_sessions) so it
  // reopens on any device, and the analysis backstops waiting on the server.
  const sessionIdRef = useRef<string>(typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : "00000000-0000-4000-8000-000000000000");
  // Links the server copy already had (photos uploaded before a freeze or
  // reload): taken over by hash, and those photos aren't uploaded again.
  const onServerFilled = useRef<(f: FilledUrls) => void>(() => {});
  const sessionSync = useRef(createSessionSync(3000, (f) => onServerFilled.current(f), (t) => onServerTook.current(t)));
  // Safe to leave (Dec 22, 2026): the server finished this batch while the page was quiet.
  const onServerTook = useRef<(t: TakenOver) => void>(() => {});
  const serverTook = useRef(false);
  /** Photos of the pick coming in now that are ready: in the phone copy before the pick is done. */
  const staged = useRef<{ photos: SlotImage[]; total: number } | null>(null);
  const stageTimer = useRef<number | null>(null);
  /** Set once the seller left this page inside the app: the batch goes on without it (left-batch.ts). */
  const left = useRef<LeftBatch | null>(null);
  // The last pick was cut off (app closed while photos were getting ready).
  const [partialPick, setPartialPick] = useState<{ ready: number; total: number } | null>(null);
  /** The seller tapped Stop: nothing sorts this batch until they say so. */
  const [sortingStopped, setSortingStopped] = useState(false);
  const [serverReady, setServerReady] = useState(false);
  const groupBackstopFor = useRef<string | null>(null);
  const [backstopTick, setBackstopTick] = useState(0);
  const sessionClosed = useRef(false);
  // Builds the server copy from the latest render (refs read at write time).
  const sessionPayload = useRef<(() => SessionPayload) | null>(null);
  const backstopKeys = useRef<Set<string>>(new Set());
  const [missingPhotosNote, setMissingPhotosNote] = useState<string | null>(null);
  // Arrived with new photos / the camera: don't restore the last batch into this one.
  const freshStart = useRef(false);
  const [parkedNote, setParkedNote] = useState<string | null>(null);
  /** Screenshots left out of the last pick (Dec 14): "Add them anyway" puts them in. */
  const [leftOutShots, setLeftOutShots] = useState<File[]>([]);
  // Items left mid-analysis by a reload / crash, resumed once (see the effect below).
  const [resumePending, setResumePending] = useState<number[] | null>(null);
  // Read, but closed before their price came back: priced after a reload.
  const [resumePrices, setResumePrices] = useState<number[] | null>(null);
  // Draft ids readable synchronously (a queued save must not create a second draft).
  const draftIdRef = useRef<Record<number, string>>({});
  // Review edits waiting to be written to their drafts (edit sync).
  const editDirty = useRef<Set<number>>(new Set());
  const editSyncTimer = useRef<number | null>(null);
  // One save at a time per item (two PATCHes with the same version would conflict).
  const saveChain = useRef<Record<number, Promise<unknown>>>({});
  // Failed background saves per item: retried a few times, then left for Retry.
  const autoSaveTries = useRef<Record<number, number>>({});
  const editSyncTries = useRef<Record<number, number>>({});
  const runEditSyncRef = useRef<() => void>(() => {});
  const saveDraftRef = useRef<(index: number, opts?: { silent?: boolean }) => Promise<string | null>>(async () => null);
  useEffect(() => { draftIdRef.current = { ...draftIdRef.current, ...draftIds }; }, [draftIds]);
  const [listingAllProgress, setListingAllProgress] = useState<{ done: number; total: number } | null>(null);
  const [analyzingProgress, setAnalyzingProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setErrorRaw] = useState<string | null>(null);
  // Safari's raw "The operation is insecure." means nothing to a seller.
  const setError = useCallback((m: string | null | ((prev: string | null) => string | null)) => {
    const clean = (x: string | null) => (x && /operation is insecure/i.test(x) ? "Couldn't read some photos on this phone. Your uploaded photos are safe: tap Make drafts again." : x);
    setErrorRaw((prev) => clean(typeof m === "function" ? m(prev) : m));
  }, []);
  // The "out of AI credit" banner goes away once no item still has that error
  // (Dec 12, 2026: it stayed up after credit was added and items retried).
  useEffect(() => {
    if (error !== OUT_OF_CREDIT_MESSAGE) return;
    if (results.some((r) => r?.error === OUT_OF_CREDIT_MESSAGE)) return;
    setError(null);
  }, [error, results]);
  const [groupingProgress, setGroupingProgress] = useState<string>("");
  /** Stops a running grouping (the "Stop" button on the grouping screen). */
  const groupingAbort = useRef<AbortController | null>(null);
  // Photo indices the seller tapped as "this is my SKU/number photo" on
  // the upload screen (Scissors button on each thumbnail) -- excluded from
  // the listing photos, same as an AI-detected marker. Any non-empty set
  // here always wins over both AI grouping paths in handleGroupPhotos --
  // it's the most explicit signal available, costs nothing, and can't be
  // wrong the way an AI guess can.
  const [manualDividers, setManualDividers] = useState<Set<number>>(new Set());
  // "New item starts here" markers: like ✂ but the photo is KEPT (no SKU
  // card needed). See src/lib/manual-dividers.ts.
  const [newItemStarts, setNewItemStarts] = useState<Set<number>>(new Set());
  const anyManualMarks = manualDividers.size > 0 || newItemStarts.size > 0;
  // Settings -> "Batch upload: item dividers" -> On. Fetched once on
  // mount; see /api/detect-item-dividers and buildGroupsFromMarkers above.
  const [autoDetectDividers, setAutoDetectDividers] = useState(false);
  // Speed plan settings (migration 054). The SKU-card split is ON by default
  // (first or last photo of each item); "off" in Settings restores the old
  // behaviour, where only the legacy "item dividers" switch turned it on.
  const [speed, setSpeed] = useState<SpeedSettings>(SPEED_DEFAULTS);
  const speedRef = useRef(speed);
  useEffect(() => { speedRef.current = speed; }, [speed]);
  const skuCardsOn = speed.skuCardMode !== "off" || autoDetectDividers;
  // Dec 22 (Sel): a batch shot with no SKU photos at all. "No SKU photos in
  // this batch" (upload screen) or Skip on the search screen: no card search,
  // the photos are grouped by look and the SKUs are typed or numbered after.
  const [noCardsBatch, setNoCardsBatch] = useState(false);
  const cardsForBatch = skuCardsOn && !noCardsBatch;
  /** Skip the SKU card search that is running now (null when none runs). */
  const skipCardSearch = useRef<(() => void) | null>(null);
  const [cardSearchOn, setCardSearchOn] = useState(false);
  // Auto-list (speed plan P1-7): Settings switch AND the server switch.
  const [autoListLive, setAutoListLive] = useState(false);
  const autoListOn = speed.autoListReady && autoListLive && !speed.automationsPaused;
  // Item -> when it lists by itself (ms). Undo removes it for this batch.
  const [autoListAt, setAutoListAt] = useState<Record<number, number>>({});
  const autoUndone = useRef<Set<number>>(new Set());
  // "List it or lot it": items made into a lot (index -> the lot draft), and
  // items held back from auto-list while their lot idea is still open (ask first).
  const [lotOf, setLotOf] = useState<Record<number, { id: string; title: string }>>({});
  const [lotDismissTick, setLotDismissTick] = useState(0);
  // Item -> server batch holding its waiting auto-list job (when the server queue is on).
  const autoListServer = useRef<Record<number, string>>({});
  // Dec 4 hardening: edits per item (an eBay check that started before an
  // edit must not count as passed for the edited item).
  const editGen = useRef<Record<number, number>>({});
  // Cancel item i's waiting server auto-list job (edit / manual List / Undo).
  // The page schedules a fresh one, stamped with the saved edit, once the
  // item passes eBay's check again -- the old job would only have stood
  // down ("you edited it") and left the item stuck on "Listing…".
  function dropServerAutoList(i: number) {
    const sb = autoListServer.current[i];
    if (!sb) return;
    delete autoListServer.current[i];
    void cancelServerBatch(sb).catch(() => {});
  }
  const [nowTick, setNowTick] = useState(0);
  // Review screen: Ready items fold to one line (open on tap) so only what
  // needs a look takes space; "Everything" shows every card in full.
  const [reviewView, setReviewView] = useState<"attention" | "all">("attention");
  // "Batch done" screen: "See all" / "Fix" open the full list again.
  const [showAllDone, setShowAllDone] = useState(false);
  const [expandedReady, setExpandedReady] = useState<Set<number>>(new Set());
  // Review list: fixing a title in place (Dec 12, advisor layout).
  // Saved as you type (Dec 24, Sel); `was` = the title before this edit, for Undo.
  const [titleEdit, setTitleEdit] = useState<{ i: number; value: string; was: string } | null>(null);
  // Items the seller closed after editing: back to a short row (Sel, Dec 12).
  const [closedCards, setClosedCards] = useState<Set<number>>(new Set());
  const openCard = (i: number) => {
    setExpandedReady((prev) => new Set(prev).add(i));
    setClosedCards((prev) => { const next = new Set(prev); next.delete(i); return next; });
  };
  // Speed plan P2-4: one optional "what the bag cost" box, split by price.
  const [haulCost, setHaulCost] = useState("");
  const [haulMsg, setHaulMsg] = useState<string | null>(null);
  // Settings -> "Store category suggestions" -> AI suggestions. Fetched
  // once on mount, same as autoDetectDividers above. The free keyword
  // match (matchStoreCategoryByKeyword) always runs regardless of this --
  // it only gates the extra per-item AI call. See
  // /api/ebay/store-categories/suggest.
  const [aiStoreCategorySuggestions, setAiStoreCategorySuggestions] = useState(false);
  const aiStoreCatRef = useRef(false);
  useEffect(() => { aiStoreCatRef.current = aiStoreCategorySuggestions; }, [aiStoreCategorySuggestions]);
  // The seller's real eBay Store Category list, fetched once on mount from
  // /api/ebay/store-categories -- empty if eBay isn't connected yet or the
  // seller hasn't set up any Store Categories, in which case the picker
  // simply doesn't render (nothing to suggest or choose from).
  const [storeCategories, setStoreCategories] = useState<StoreCategoryLite[]>([]);
  const storeCategoriesRef = useRef<StoreCategoryLite[]>([]);
  useEffect(() => { storeCategoriesRef.current = storeCategories; }, [storeCategories]);
  // Per-item store category choice, keyed by item index. undefined = not
  // suggested/picked yet; null = explicitly "no category". Seeded by the
  // free keyword match right after analysis, upgraded by the AI pass if
  // that setting is on and it finds a match, and always overridable by
  // hand via the chip next to each item's SKU field below.
  const [storeCategoryChoice, setStoreCategoryChoice] = useState<Record<number, StoreCategoryLite | null>>({});
  // Which item's store-category dropdown is currently open (at most one at
  // a time), or null if none.
  const [storeCategoryPickerOpen, setStoreCategoryPickerOpen] = useState<number | null>(null);
  // Bulk-edit selection on the results screen — lets a seller set condition
  // or heavy-item shipping across many items at once instead of one row at
  // a time, the single most-requested gap found in the "list 40 a day"
  // workflow audit. Only items that haven't been saved/listed yet are
  // selectable, matching every per-item control's own disabled={saveStatus[i] === "saved"}
  // rule below — editing a value that's already locked in on eBay would be
  // silently meaningless.
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [bulkCondition, setBulkCondition] = useState<Condition>(CONDITIONS[2]);
  // Bulk store category -- holds the picked category's id (a <select>
  // needs a string value); resolved back to the real StoreCategoryLite
  // object from `storeCategories` at apply time. "" means "— None —".
  const [bulkStoreCategoryId, setBulkStoreCategoryId] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false); // bulk-edit panel accordion — starts collapsed per mock, opened manually
  const fileInput = useRef<HTMLInputElement | null>(null);
  // In-app batch camera (src/components/BatchCamera.tsx).
  const [cameraOpen, setCameraOpen] = useState(false);
  // Index the next added photo will get -- kept in a ref so rapid shots
  // between renders still get distinct indices.
  const photoCountRef = useRef(0);
  // A camera-roll pick is being prepared: further picks wait (photo numbering).
  const pickBusy = useRef(false);
  // Same thing for the screen: nothing may group, hand over or shoot until
  // the pick is in the batch (it would be left out of every item).
  const [adding, setAdding] = useState(false);
  const [intake] = useState(() => createIntakeStore());
  // The phone's photo screen is open: auto-start waits, because leaving this
  // step while it's open loses the pick.
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (!pickerOpen) return;
    // iOS doesn't always say the photo screen was swiped away, but a touch on
    // our page means it's gone.
    const closed = () => setPickerOpen(false);
    window.addEventListener("pointerdown", closed, { capture: true });
    window.addEventListener("keydown", closed, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", closed, { capture: true });
      window.removeEventListener("keydown", closed, { capture: true });
    };
  }, [pickerOpen]);
  function beginIntake(total: number) {
    pickBusy.current = true;
    setAdding(true);
    intake.begin(total);
  }
  function endIntake() {
    pickBusy.current = false;
    setAdding(false);
    intake.end();
  }
  useEffect(() => {
    // Photos are only ever appended (or the batch cleared / restored), so
    // never move the counter backwards past shots still being added.
    photoCountRef.current = photos.length === 0 ? 0 : Math.max(photoCountRef.current, photos.length);
  }, [photos.length]);
  // Indices the auto-save effect (below handleSaveDraft) has already
  // persisted, so it never re-saves an item just because `results`
  // changed again for an unrelated reason (a pricing lookup landing).
  const autoSavedForIndex = useRef<Set<number>>(new Set());
  const autoSavingForIndex = useRef<Set<number>>(new Set());
  const draftUpdatedAt = useRef<Record<number, string>>({});
  // Supabase Storage URL each photo slot has already uploaded to, keyed by
  // photo index (not group/item index -- a photo's own data never changes
  // once picked, only which item it belongs to). handleSaveDraft now runs
  // repeatedly per item -- once silently right after analysis, again on an
  // explicit "Save draft", again inside handleListOnEbay's internal
  // re-save -- and before this cache existed every one of those re-ran the
  // full photo upload for the whole group. Across a real batch that meant
  // the same unchanged photos crossing the network 2-3x each for nothing.
  const uploadedPhotoUrls = useRef<Record<number, string>>({});
  // Auto photo fix: uploaded originals behind fixed photos (photoIdx -> URL).
  const uploadedOriginalUrls = useRef<Record<number, string>>({});
  /** Originals on their way up early (big batches). */
  const originalUploads = useRef<Set<number>>(new Set());
  // Background uploads (Volume Phase 1): each photo starts uploading as
  // soon as it's compressed, UPLOAD_CONCURRENCY at a time with retries.
  // uploadPromises lets analysis/save wait for an in-flight upload instead
  // of starting a second one. uploadGen invalidates uploads from a
  // discarded batch so a late finish can't land on a new batch's photo.
  const uploadLimiter = useRef(createLimiter(UPLOAD_CONCURRENCY));
  // 6 at once on a good signal, UPLOAD_CONCURRENCY normally, one at a time on a weak one.
  const uploadPace = useRef(createLanePacer(UPLOAD_CONCURRENCY, UPLOAD_CONCURRENCY_FAST));
  const uploadPromises = useRef<Record<number, Promise<string | undefined>>>({});
  /** Photos whose background upload gave up (tried again when they're needed). */
  const failedUploads = useRef<Set<number>>(new Set());
  // Server copy already had these photos' links: use them, skip their uploads.
  onServerFilled.current = (filled) => {
    const byHash = new Map(Object.entries(filled));
    if (byHash.size === 0) return;
    setPhotos((prev) => {
      let changed = false;
      const next = prev.map((p, i) => {
        const id = photoIdOf(p);
        const url = !p.url && id ? byHash.get(id) : undefined;
        if (!url) return p;
        changed = true;
        uploadedPhotoUrls.current[i] = url;
        return { ...p, url };
      });
      if (changed) {
        // A photo whose phone copy died ("?" picture) now shows the server copy.
        void repairDeadPhotos(next).then(({ fixes }) => {
          if (fixes.size) setPhotos((cur) => cur.map((p) => fixes.get(p) ?? p));
        });
      }
      return changed ? next : prev;
    });
  };
  const uploadGen = useRef(0);
  const [uploadProgress, setUploadProgress] = useState({ done: 0, failed: 0, total: 0 });
  // Per-stage timings for this batch (see BatchTimingsPanel).
  const timingsRef = useRef<BatchTimings>(newTimings());
  const [timingsSnap, setTimingsSnap] = useState<BatchTimings>(() => timingsRef.current);
  const bumpTimings = () => setTimingsSnap({ ...timingsRef.current });
  // Speed plan Phase 0 (src/lib/session-metrics.ts): Sel's own time and taps
  // per item, and which AI fields he corrected, for Settings -> App health.
  const sessionRef = useRef<SessionState>(newSession());
  const aiSnapshots = useRef<Record<number, ItemSnapshot>>({});
  const touchedFields = useRef<Record<number, Set<ReviewField>>>({});
  const resultsRef = useRef<AiResult[]>([]);
  // Speed plan P2 (resilience): items handed to the server queue when the
  // page was hidden mid-analysis. The page never saves or analyses them again.
  const handedOff = useRef<Set<number>>(new Set());
  const serverBatchId = useRef<string | null>(null);
  const handoffOnHide = useRef<(() => void) | null>(null);
  const [serverHandoff, setServerHandoff] = useState<{ batchId: string; count: number } | null>(null);
  // What the server did with each handed-off item (followed while the page is open).
  const [handoffDone, setHandoffDone] = useState<Record<number, { draftId: string; title?: string }>>({});
  // Review & list Approve/Skip choices (kept in the batch snapshot too).
  const [queueDecisions, setQueueDecisions] = useState<Decisions>({});
  useEffect(() => { resultsRef.current = results; }, [results]);
  function startSession() {
    // A brand-new batch: its own server copy, queue batch and backstops.
    sessionIdRef.current = crypto.randomUUID();
    sessionClosed.current = false;
    sessionSync.current.cancel();
    backstopKeys.current = new Set();
    serverBatchId.current = null;
    handedOff.current = new Set();
    setServerHandoff(null);
    setHandoffDone({});
    setMissingPhotosNote(null);
    const old = summarizeSession(sessionRef.current);
    if (old.items > 0) reportSession(old, true);
    sessionRef.current = newSession();
    aiSnapshots.current = {};
    touchedFields.current = {};
    setNoCardsBatch(false);
    setPartialPick(null);
    setSortingStopped(false);
    groupBackstopFor.current = null;
    // A new batch: forget the camera's marks and early answers.
    camCards.current = new Set(); camStarts.current = new Set(); camCardOwner.current = new Map();
    camCardSku.current = {}; preAnalyzed.current = new Map(); preNotStarted.current.forEach((skip) => skip()); camPhotos.current = [];
  }
  const lastTouched = useRef<number | null>(null);
  const stepRef = useRef(step);
  useEffect(() => { stepRef.current = step; }, [step]);
  function touchField(i: number, f: ReviewField) {
    (touchedFields.current[i] ??= new Set()).add(f);
  }
  /** Listflow changed item i by itself: not a correction by the seller. */
  function carryFix(i: number, before: AiResult, after: AiResult) {
    const ai = aiSnapshots.current[i];
    if (ai) aiSnapshots.current[i] = carryAutoFix(ai, reviewSnapshot(before), reviewSnapshot(after));
  }
  // Remember the AI's first answer for each item (before any edit).
  useEffect(() => {
    results.forEach((r, i) => {
      if (!r || r.pending || r.error || aiSnapshots.current[i]) return;
      aiSnapshots.current[i] = reviewSnapshot(r);
    });
  }, [results]);
  // Every tap/keypress on this screen, credited to the item card it landed on.
  useEffect(() => {
    const onInteract = (e: Event) => {
      try {
        const el = e.target as Element | null;
        const card = el?.closest?.('[id^="result-item-"]');
        // The review and the photo viewer sit outside the cards (Dec 23):
        // the review names its draft, and the viewer belongs to the item
        // that was touched last.
        const area = el?.closest?.("[data-lf-step]");
        const screen = (area?.getAttribute("data-lf-step") ?? null) as SessionStep | null;
        const draft = area?.getAttribute("data-lf-draft");
        let item: number | null = card ? Number(card.id.slice("result-item-".length)) : null;
        if (item === null && draft) { const k = queueIndexOf(draft); item = k >= 0 ? k : null; }
        if (item === null && screen === "viewer") item = lastTouched.current;
        if (item !== null && !Number.isInteger(item)) item = null;
        lastTouched.current = item;
        const st = stepRef.current;
        recordInteraction(sessionRef.current, Date.now(), item, {
          step: screen ?? (st === "upload" ? "photos" : st === "results" ? "list" : "grouping"),
          key: e.type === "keydown",
          ...(screen === "review" ? { kind: tapKindOf(el) } : {}),
        });
      } catch {
        /* measuring must never break a tap */
      }
    };
    // The browser cancels the touch when it becomes a scroll.
    const onScroll = () => lastWasScroll(sessionRef.current);
    document.addEventListener("pointercancel", onScroll, { capture: true, passive: true });
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      reportSession(summarizeSession(sessionRef.current), true);
      // Speed plan P2: items still being analysed continue on the server.
      try { handoffOnHide.current?.(); } catch { /* never block hiding */ }
    };
    document.addEventListener("pointerdown", onInteract, { capture: true, passive: true });
    document.addEventListener("keydown", onInteract, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("pointerdown", onInteract, { capture: true });
      document.removeEventListener("keydown", onInteract, { capture: true });
      document.removeEventListener("pointercancel", onScroll, { capture: true });
      document.removeEventListener("visibilitychange", onHide);
      reportSession(summarizeSession(sessionRef.current), true);
    };
  }, []);
  /** Item listed / saved: which fields differ from the AI's answer (Phase 0). */
  function recordReviewDone(i: number, how: "listed" | "saved") {
    try {
      const r = resultsRef.current[i];
      if (!r) return;
      const sug = suggestionFor(i);
      const aiPrice = moneyText(sug.suggestedPrice > 0 ? sug.suggestedPrice : null);
      // The floor follows the price by itself; only a typed floor counts as a correction.
      const aiFloor = "auto";
      const ai = { ...(aiSnapshots.current[i] ?? reviewSnapshot(r)), price: aiPrice, floor: aiFloor };
      const final = reviewSnapshot(r, { price: priceTextFor(i, sug), floor: customFloors[i] !== undefined ? floorTextFor(i, sug) : aiFloor });
      const fields = [...new Set([...correctedFields(ai, final), ...(touchedFields.current[i] ?? [])])];
      const entry = recordItemDone(sessionRef.current, i, how, fields, readyAtStart.current[i]);
      if (entry) reportTiming("review", entry.ms, true, { taps: entry.taps, fields: entry.fields });
      reportSession(summarizeSession(sessionRef.current));
    } catch {
      /* measuring must never break listing */
    }
  }
  const readyAtStart = useRef<Record<number, boolean>>({});
  const [publishSpans, setPublishSpans] = useState<PublishSpan[]>([]);
  // Server-side background processing (Volume Phase 3, migration 029).
  // null = unknown yet; false = not switched on (today's in-app flow only).
  const [bgAvailable, setBgAvailable] = useState<boolean | null>(null);
  // Readable from callbacks made before the answer came back (auto-start timers).
  const bgRef = useRef<boolean | null>(null);
  useEffect(() => { bgRef.current = bgAvailable; }, [bgAvailable]);
  const [handoff, setHandoff] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    let timer: number | null = null;
    // One lost request on a weak signal shouldn't switch the server's help off for the whole batch.
    const ask = (tries: number) => {
      fetchBatches()
        .then((d) => { if (!off) setBgAvailable(d.available); })
        .catch(() => {
          if (off) return;
          setBgAvailable(false);
          if (tries < 10) timer = window.setTimeout(() => ask(tries + 1), 10_000);
        });
    };
    ask(0);
    return () => { off = true; if (timer !== null) window.clearTimeout(timer); };
  }, []);
  const pauseRef = useRef(false);
  const cancelRef = useRef(false);
  // Tracks the batch_jobs id for whichever bulk listing run
  // (handleListAllOnEbay or handleRetryFailedListings) is currently in
  // flight, so pauseBatch/cancelBatch can sync that durable record's
  // status too -- null when no run is active (including the per-row
  // single "List" click, which isn't part of a tracked batch at all).
  const activeBatchJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    pauseRef.current = batchPaused;
  }, [batchPaused]);

  async function waitForBatchResume() {
    while (pauseRef.current && !cancelRef.current) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
  }

  useEffect(() => {
    let cancelled = false;
    // The phone's copy and the server's copy (no work lost, Dec 2026): the
    // newer one opens. The server copy is what brings a batch back after a
    // dead phone, a cleared browser or on another device.
    // Opened from the Batches list (?session=<id>): that batch, not the latest.
    const wanted = (() => {
      const v = new URLSearchParams(window.location.search).get("session");
      return v && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
    })();
    // Left this page inside the app a moment ago: its uploads are still going.
    // Take the batch back first, or let it finish by itself when new photos
    // start another one (freshStart is set right after this effect).
    const goingOn = leftBatch.get();
    let keptGoing = false;
    let stillUploading = false;
    void Promise.resolve().then(async () => {
      if (!goingOn) return;
      if (freshStart.current) { goingOn.leavePhoneCopy(); keptGoing = true; stillUploading = goingOn.busy(); return; }
      await goingOn.takeBack();
      // Its server sorting job may be waiting: reading the items here claims the batch first.
      groupBackstopFor.current = goingOn.sessionId;
      if (leftBatch.get() === goingOn) leftBatch.set(null);
    }).then(async () => {
      // The server says which batch is still unfinished, from what's on eBay
      // now, and whether the one on this phone is a leftover (Dec 23).
      const phone = (await loadBatchRecovery().catch(() => null)) as SessionSnapshot | null;
      const [latest, asked] = await Promise.all([fetchLatestSession(phone), wanted ? fetchSessionById(wanted) : null]);
      if (latest.phoneOver && phone?.sessionId !== goingOn?.sessionId) {
        await clearBatchRecovery().catch(() => {});
        return [null, asked ?? latest.session] as const;
      }
      return [phone, asked ?? latest.session] as const;
    }).then(async ([local, server]) => {
      if (keptGoing && (server?.id === goingOn?.sessionId || (local as SessionSnapshot | null)?.sessionId === goingOn?.sessionId)) {
        if (cancelled) return;
        setParkedNote(`Your last batch keeps going by itself${stillUploading ? ": its photos are still uploading while you work on this one" : ": its photos are all uploaded"}. You'll find it on Batches.`);
        recoveryHydrated.current = true;
        return;
      }
      // The server took this phone's batch over while the app was closed: it's
      // on Batches now. Photos it never got start a batch of their own.
      let localIn = local as SessionSnapshot | null;
      if (localIn?.sessionId && localIn.photos?.length && localIn.sessionId !== server?.id && (localIn.step === "upload" || localIn.step === "grouping")) {
        const took = await fetchTakenOver(localIn.sessionId);
        if (took && !cancelled) {
          const left = leftoverPhotos(localIn.photos, took.photoIds);
          if (left.length === 0) {
            await clearBatchRecovery().catch(() => {});
            localIn = null;
            if (!freshStart.current && !wanted) { router.replace(`/batches?batch=${took.batchId}`); return; }
          } else {
            localIn = { ...localIn, step: "upload", photos: left, groups: [], results: [], sessionId: crypto.randomUUID(), serverFinish: null };
            if (!freshStart.current) setParkedNote(`Listflow kept going with your batch while you were away: it's on Batches. ${left.length} photo${left.length === 1 ? "" : "s"} it didn't have yet ${left.length === 1 ? "is" : "are"} here.`);
          }
        }
      }
      if (cancelled) return;
      if (wanted) window.history.replaceState(window.history.state, "", "/batch-upload");
      const serverSnap = server ? ({ ...(server.state as SessionSnapshot), sessionId: server.id, savedAt: (server.state as SessionSnapshot).savedAt ?? (server.savedAt ? Date.parse(server.savedAt) : 0) }) : null;
      const localSnap = localIn;
      const localOther = !!localSnap?.photos?.length && localSnap.sessionId !== server?.id;
      // Photos on this phone that never reached the server would be lost by
      // switching batches: keep the phone's batch open instead.
      const localUnsent = localOther && (localSnap!.photos as { url?: string }[]).some((p) => !p.url);
      if (wanted && server?.id === wanted && localSnap?.sessionId !== wanted && localUnsent) {
        setError("Your batch on this phone still has photos uploading. Finish or wait for it, then open the other batch from Batches.");
      }
      const opening = !!wanted && server?.id === wanted && localSnap?.sessionId !== wanted;
      const chosen = opening
        ? (localUnsent ? { pick: localSnap, from: "local" as const } : { pick: serverSnap, from: "server" as const })
        : pickNewer<SessionSnapshot | null>(localSnap, serverSnap);
      let raw = chosen.pick;
      if (raw && chosen.from === "server") {
        // Same batch on this phone: photos that never uploaded come from the phone's copy.
        const sameBatch = !!localSnap?.sessionId && localSnap.sessionId === raw.sessionId;
        const { snapshot, missingPhotos } = fromServerSnapshot(raw, sameBatch ? (localSnap!.photos as unknown[]) : undefined);
        raw = snapshot;
        if (missingPhotos > 0) setMissingPhotosNote(`${missingPhotos} photo${missingPhotos === 1 ? "" : "s"} never finished uploading and ${missingPhotos === 1 ? "isn't" : "aren't"} on this phone anymore, so ${missingPhotos === 1 ? "it" : "they"} couldn't come back. ${missingPhotos === 1 ? "It's" : "They're"} still in your camera roll: tap Add photos and pick ${missingPhotos === 1 ? "it" : "them"} again.`);
      }
      // The phone's own copy of an OLDER batch that the server copy replaced: close that one.
      if (localSnap && raw !== localSnap && localSnap.sessionId && localSnap.sessionId !== raw?.sessionId) {
        void clearBatchRecovery().catch(() => {});
      }
      // Re-check with the server before offering anything (Dec 1, 2026 bug:
      // an item listed from here came back as "unfinished" after reopening,
      // and the stale copy was saved over the listed item's row).
      const ids = Object.values(raw?.draftIds ?? {}).filter(Boolean);
      let statuses: DraftServerStatus[] | null = null;
      if (raw && ids.length) {
        try {
          statuses = (await apiFetch<{ items?: DraftServerStatus[] }>(`/api/drafts/status?ids=${encodeURIComponent(ids.join(","))}`)).items ?? null;
        } catch {
          statuses = null; // offline: fall back to what this phone knew
        }
      }
      // Finished on the server and all on eBay already: nothing to continue.
      const allListed = await handoffAllListed(raw as SessionSnapshot | null);
      if (cancelled) return;
      const checked = allListed ? null : checkRecovery(raw, statuses);
      // New photos (Upload / Take photos) always start a NEW batch (Dec 2026
      // fix: they used to be mixed into the restored one -- junk "item 1"
      // drafts, wasted AI, photos landing on the wrong item). The last batch
      // is set aside, never lost: its drafts are in Drafts, and if anything
      // in it isn't a draft yet its server copy stays open, so the server
      // finishes it and it can be continued later.
      if (freshStart.current && checked?.snapshot?.photos?.length) {
        const res = (checked.snapshot.results ?? []) as AiResult[];
        const ids = checked.snapshot.draftIds ?? {};
        const cutOff = checked.snapshot.partialPick;
        const allDrafts = res.length > 0 && res.every((r, i) => !!r?.error || !!ids[i] || i in checked.listed);
        if (allDrafts) {
          if (raw?.sessionId) closeSession(raw.sessionId);
          void clearBatchRecovery().catch(() => {});
          setParkedNote(`Your last batch's ${checked.unfinished} item${checked.unfinished === 1 ? " is" : "s are"} in Drafts. This is a new batch.`);
        } else if (cutOff && res.length === 0) {
          // A pick that was cut off, picked again: this one replaces it.
          if (raw?.sessionId) closeSession(raw.sessionId, { hide: true });
          void clearBatchRecovery().catch(() => {});
          setParkedNote(`The pick that was cut off earlier (${checked.snapshot.photos.length} photos) was replaced by this one. Those photos are still in your camera roll.`);
          recoveryHydrated.current = true;
          return;
        } else {
          setParkedNote("Your last batch was set aside, and its items keep going into Drafts. This is a new batch. To add photos to the last one instead, open it from Batches.");
        }
        // Home keeps a way back to it for a few days (ContinueBatchCard).
        rememberParkedBatch(checked.unfinished, Date.now(), Object.values(ids).filter(Boolean));
        recoveryHydrated.current = true;
        return;
      }
      if (raw && !checked) {
        // Nothing left to finish: close that batch everywhere. New photos may
        // already have their own batch open here: leave that one alone.
        if (freshStart.current) {
          if (raw.sessionId) closeSession(raw.sessionId);
          void clearBatchRecovery().catch(() => {});
        } else {
          if (raw.sessionId) sessionIdRef.current = raw.sessionId;
          void dropRecovery();
        }
      }
      const snapshot = checked?.snapshot ?? null;
      // Only required photos.length to be truthy -- previously this also
      // required snapshot.groups.length, so a crash/close any time
      // between selecting photos and grouping finishing (which the
      // app's own copy warns can take "a few minutes across several
      // rounds" for a big batch) was unrecoverable even though a valid
      // snapshot had already been written seconds earlier. Ungrouped
      // photos now land back on the upload step with the selection
      // intact, ready to re-run grouping, instead of vanishing.
      if (snapshot?.photos.length) {
        const hasGroups = snapshot.groups.length > 0;
        const restoredStep =
          hasGroups && (snapshot.step === "results" || snapshot.step === "review") ? snapshot.step : "upload";
        setStep(restoredStep);
        // New-style photos come back as Blobs: give each a fresh preview URL
        // (blob: URLs don't survive a reload). Legacy ones keep their data URL.
        const restoredPhotos = (snapshot.photos as SlotImage[]).map((p) => {
          // blob: URLs don't survive a reload: remake them (thumbnail too).
          const { thumbUrl: _stale, ...rest } = p;
          void _stale;
          const fresh = rest.blob ? { ...rest, previewUrl: trackUrl(URL.createObjectURL(rest.blob)) } : rest;
          return rest.thumbBlob ? { ...fresh, thumbUrl: trackUrl(URL.createObjectURL(rest.thumbBlob)) } : fresh;
        });
        setPhotos(restoredPhotos);
        photoCountRef.current = restoredPhotos.length;
        // iPhone can hand back dead photo Blobs after a reload (broken "?"
        // pictures, Dec 12, 2026): switch those to their server copy.
        void repairDeadPhotos(restoredPhotos).then(({ fixes, lost }) => {
          if (cancelled) return;
          if (fixes.size) setPhotos((prev) => prev.map((p) => fixes.get(p) ?? p));
          if (lost > 0) setMissingPhotosNote(`${lost} photo${lost === 1 ? "" : "s"} couldn't be read back on this phone and ${lost === 1 ? "wasn't" : "weren't"} uploaded yet. ${lost === 1 ? "It's" : "They're"} still in your camera roll: tap Add photos and pick ${lost === 1 ? "it" : "them"} again.`);
        });
        restoredPhotos.forEach((p, i) => {
          if (p.url) uploadedPhotoUrls.current[i] = p.url;
        });
        startBackgroundUploads(
          restoredPhotos.map((p, i) => ({ idx: i, photo: p })).filter(({ photo }) => !photo.url)
        );
        setGroups(snapshot.groups);
        groupsRef.current = snapshot.groups;
        setResults(snapshot.results as AiResult[]);
        resultsRef.current = snapshot.results as AiResult[];
        // This batch's server copy + server queue bookkeeping carry on.
        const extra = snapshot as SessionSnapshot;
        if (extra.sessionId) sessionIdRef.current = extra.sessionId;
        sessionClosed.current = false;
        if (extra.partialPick) setPartialPick(extra.partialPick);
        if (extra.serverBatchId) serverBatchId.current = extra.serverBatchId;
        backstopKeys.current = new Set(extra.backstopKeys ?? []);
        handedOff.current = new Set(extra.handedOff ?? []);
        if (extra.serverBatchId && handedOff.current.size) setServerHandoff({ batchId: extra.serverBatchId, count: handedOff.current.size });
        if (snapshot.costs) setCosts(snapshot.costs);
        // Approve/Skip choices made in Review & list survive a reload.
        if (snapshot.queueDecisions) setQueueDecisions(snapshot.queueDecisions);
        const failedBefore = Object.entries(snapshot.listErrors ?? {}).filter(([k]) => !checked?.listed?.[Number(k)]);
        // SKU-card numbers read during grouping (a reload on the group check
        // used to lose them, and auto-list then refused every item).
        if (snapshot.skuCardInfo) setSkuCardInfo(snapshot.skuCardInfo);
        if (snapshot.cardPosition) cardPosRef.current = snapshot.cardPosition;
        if (snapshot.skuByPhoto) skuByPhoto.current = Object.fromEntries(Object.entries(snapshot.skuByPhoto).map(([k, v]) => [Number(k), v]));
        setCustomPrices(snapshot.customPrices);
        if (snapshot.customFloors) setCustomFloors(snapshot.customFloors);
        setCustomSkus(snapshot.customSkus);
        setDraftIds(snapshot.draftIds);
        if (snapshot.heavyItems) setHeavyItems(snapshot.heavyItems);
        // Recovered per-item shipping modes are ignored: calculated-only.
        if (snapshot.storeCategoryChoice) setStoreCategoryChoice(snapshot.storeCategoryChoice);
        // Items already on eBay come back as Listed (collapsed, never saved
        // over). Items that already have a draft row aren't auto-saved again
        // either: the row is the real copy; the seller's next Save/List syncs it.
        const listed = checked?.listed ?? {};
        listedRef.current = Object.fromEntries(Object.keys(listed).map((k) => [Number(k), true as const]));
        setListedUrls(listed);
        setListStatus(Object.fromEntries([...failedBefore.map(([k]) => [Number(k), "error" as const]), ...Object.keys(listed).map((k) => [Number(k), "listed" as const])]));
        if (failedBefore.length) setListErrors(Object.fromEntries(failedBefore.map(([k, v]) => [Number(k), v])));
        for (const k of Object.keys(snapshot.draftIds ?? {})) autoSavedForIndex.current.add(Number(k));
        // Server versions: a save from this recovered copy only lands if
        // nobody changed the item since (another device / the editor).
        if (checked) {
          for (const [k, v] of Object.entries(checked.versions)) draftUpdatedAt.current[Number(k)] = v;
          if (checked.removed.length) {
            for (const i of checked.removed) removedRef.current[i] = true;
            setSaveErrors((prev) => ({ ...prev, ...Object.fromEntries(checked.removed.map((i) => [i, REMOVED_ELSEWHERE])) }));
          }
        }
        if (checked && checked.unfinished > 0) setRecoveredBatch(checked.unfinished);
        // Items that were still being analysed when the page died: finish them
        // (before this, they spun on "Analyzing item…" forever).
        const stuck = (snapshot.results as AiResult[]).map((r, i) => (r?.pending && !handedOff.current.has(i) ? i : -1)).filter((i) => i >= 0);
        if (hasGroups && stuck.length) setResumePending(stuck);
        // Items whose price was still being looked up used to keep a guessed
        // price for good after a reload (Dec 23).
        const unpriced = (snapshot.results as AiResult[]).map((r, i) => (r && !r.pending && !r.error && !r.pricing && !snapshot.customPrices?.[i] && !listed[i] && !removedRef.current[i] && !handedOff.current.has(i) ? i : -1)).filter((i) => i >= 0);
        if (hasGroups && unpriced.length) setResumePrices(unpriced);
      }
      recoveryHydrated.current = true;
    }).catch(() => {
      recoveryHydrated.current = true;
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount; startBackgroundUploads only reads refs
  }, []);

  // Recovery copy (Dec 4 hardening). Was a pure 750 ms debounce: during a
  // batch something changes every few hundred ms (analysis, prices, saves),
  // so the copy was never written until the page went quiet -- a tab Safari
  // reloaded mid-batch came back at the UPLOAD step, re-analysed every item
  // (double AI cost) and saved every item a second time (duplicate drafts).
  // Now: at most one write per 750 ms but never later than that after a
  // change (throttle), and an immediate write when the page is hidden or left.
  function dropRecovery(): Promise<void> {
    recoveryLatest.current = null;
    // The server copy too (waiting backstops stand down); later changes on
    // this page start a fresh copy, like the phone's own one.
    sessionSync.current.cancel();
    if (!sessionClosed.current) closeSession(sessionIdRef.current);
    sessionClosed.current = true;
    if (recoveryWriteTimer.current !== null) { window.clearTimeout(recoveryWriteTimer.current); recoveryWriteTimer.current = null; }
    return clearBatchRecovery().catch(() => {});
  }
  const buildSnapshot = useRef<(() => SessionSnapshot) | null>(null);
  // Each photo is kept on the phone as soon as it's ready (Dec 22): closing
  // the app mid-pick used to lose the whole pick. Its bytes are written once.
  function stagePhoto(photo: SlotImage) {
    if (!staged.current) return;
    staged.current.photos.push(photo);
    if (left.current) { left.current.addPhoto(photo); return; }
    if (stageTimer.current !== null) return;
    stageTimer.current = window.setTimeout(() => { stageTimer.current = null; flushStaged(); }, 1500);
  }
  function flushStaged() {
    const st = staged.current;
    if (left.current || !st?.photos.length || !recoveryHydrated.current || !buildSnapshot.current) return;
    const snap = buildSnapshot.current();
    const first = snap.photos.length - st.photos.length;
    // Uploaded already: the server copy is enough, no need to write its bytes too.
    const kept = (snap.photos as SlotImage[]).map((p, i) => {
      const url = i >= first ? uploadedPhotoUrls.current[i] : undefined;
      return url ? { ...p, url, blob: undefined, originalBlob: undefined, previewUrl: url } : p;
    });
    void saveBatchRecovery({ ...snap, photos: kept } as SessionSnapshot).catch(() => {});
  }
  const [cameraFinishing, setCameraFinishing] = useState(false);
  // The page is closing but the app isn't (Home, Drafts...): uploads and a
  // pick still coming in go on in this tab, saved by left-batch.ts instead
  // of by React, and the server sorts the batch once every photo is up.
  const leaveInfo = useRef<{ goes: boolean; cards: boolean }>({ goes: false, cards: false });
  const leavePage = useRef<() => void>(() => {});
  leavePage.current = () => {
    if (left.current || !recoveryHydrated.current || sessionClosed.current || serverTook.current || !buildSnapshot.current) return;
    const snap = buildSnapshot.current();
    const picking = !!staged.current;
    if (!snap.photos.length && !picking) return;
    const list = (snap.photos as SlotImage[]).map((p, i) => (!p.url && uploadedPhotoUrls.current[i] ? { ...p, url: uploadedPhotoUrls.current[i] } : p));
    const { goes, cards } = leaveInfo.current;
    if (!picking && !goes && list.every((p) => !!p.url)) return; // nothing left to carry on
    // Sorting can't finish without the page (its pictures are gone): stop paying for it.
    if (snap.step === "grouping") groupingAbort.current?.abort();
    left.current = createLeftBatch({
      snapshot: { ...snap, photos: list },
      picking,
      finish: goes ? { cards } : null,
      savePhone: (x) => saveBatchRecovery(x),
      saveServer: (x) => {
        sessionSync.current.schedule(sessionIdRef.current, () => ({ state: toServerSnapshot(x), doneKeys: doneKeysOf(x.results), step: x.step, itemCount: x.groups.length, savedAt: x.savedAt ?? Date.now() }));
        return sessionSync.current.flush();
      },
      arm: (sid) => enqueueGroupBackstop(sid).then((res) => !!res?.available),
      upload: (missing) => {
        const all = [...photosForRetry.current, ...(staged.current?.photos ?? leftPick.current)];
        startBackgroundUploads(missing.filter((i) => all[i]).map((i) => ({ idx: i, photo: all[i] })));
      },
      stopUploads: () => { uploadGen.current++; },
    });
    leftBatch.set(left.current);
  };
  /** The pick that finished after the page was left (its photos never reached React). */
  const leftPick = useRef<SlotImage[]>([]);
  // Nothing in this batch waits for the seller and every photo is uploaded:
  // the server may sort and read it if the app is closed. null = not (yet).
  const serverFinish = useMemo(() => {
    const goesByItself = step === "grouping" || (step === "upload" && cardsForBatch && speed.autoStart && recoveredBatch === false);
    const waits = adding || pickerOpen || cameraOpen || cameraFinishing || !!handoff || anyManualMarks || !!partialPick || sortingStopped;
    leaveInfo.current = {
      goes: bgAvailable !== false && goesByItself && !(cameraOpen || cameraFinishing || handoff || anyManualMarks || partialPick || sortingStopped),
      cards: cardsForBatch,
    };
    return bgAvailable === true && goesByItself && !waits && photos.length > 0 && photos.every((p) => !!p.url && !!p.pid) ? { cards: cardsForBatch } : null;
  }, [step, cardsForBatch, speed.autoStart, recoveredBatch, adding, pickerOpen, cameraOpen, cameraFinishing, handoff, anyManualMarks, partialPick, sortingStopped, bgAvailable, photos]);
  // Screen stays on while photos are getting ready or uploading: a locked phone stops both.
  const sending = adding || (online && photos.length > 0 && uploadProgress.done + uploadProgress.failed < uploadProgress.total);
  useEffect(() => (sending ? keepAwake() : undefined), [sending]);
  // Big batch: uploaded photos give their full-size picture back (KEEP_FULL_PHOTOS_MAX).
  useEffect(() => {
    if (photos.length <= KEEP_FULL_PHOTOS_MAX || adding || viewer || cropTarget) return;
    const t = window.setTimeout(() => {
      const freed: string[] = [];
      const next = photosForRetry.current.map((p, i) => {
        const url = p.url;
        if (!url || !p.thumbUrl || !(p.blob || p.originalBlob)) return p;
        const keepOriginal = p.originalBlob && !uploadedOriginalUrls.current[i];
        if (!p.blob && keepOriginal) return p;
        if (p.previewUrl.startsWith("blob:")) freed.push(p.previewUrl);
        return { ...p, blob: undefined, previewUrl: url, ...(keepOriginal ? {} : { originalBlob: undefined }) };
      });
      if (next.every((p, i) => p === photosForRetry.current[i])) return;
      const before = photosForRetry.current;
      setPhotos((prev) => (prev === before ? next : prev.map((p, i) => (p === before[i] ? next[i] : p))));
      window.setTimeout(() => { for (const u of freed) { previewUrls.current.delete(u); URL.revokeObjectURL(u); } }, 1000);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [photos, adding, viewer, cropTarget]);
  // ...and the untouched copies of auto-fixed photos are uploaded early
  // (saving the draft would do it anyway), so they can be let go too.
  useEffect(() => {
    if (photos.length <= KEEP_FULL_PHOTOS_MAX || adding || !photos.every((p) => !!p.url)) return;
    const gen = uploadGen.current;
    photos.forEach((p, i) => {
      const orig = p.originalBlob;
      if (!orig || uploadedOriginalUrls.current[i] || originalUploads.current.has(i)) return;
      originalUploads.current.add(i);
      void uploadLimiter.current
        .run(async () => {
          if (gen !== uploadGen.current || uploadedOriginalUrls.current[i]) return;
          const url = await uploadThumbnail(orig, { key: `${photoKey(batchKey.current, i)}-orig` });
          if (gen !== uploadGen.current) return;
          uploadedOriginalUrls.current[i] ??= url;
          setPhotos((prev) => prev.map((x, k) => (k === i && x.originalBlob === orig ? { ...x, originalBlob: undefined } : x)));
        })
        .catch(() => { if (gen === uploadGen.current) originalUploads.current.delete(i); }); // kept in memory; the draft save tries again
    });
  }, [photos, adding]);
  const recoveryLatest = useRef<(() => Parameters<typeof saveBatchRecovery>[0]) | null>(null);
  const flushRecovery = useRef<() => void>(() => {});
  flushRecovery.current = () => {
    if (recoveryWriteTimer.current !== null) { window.clearTimeout(recoveryWriteTimer.current); recoveryWriteTimer.current = null; }
    const build = recoveryLatest.current;
    recoveryLatest.current = null;
    if (build) void saveBatchRecovery(build()).catch(() => {
      // Draft rows remain the durable fallback if browser recovery storage fails.
    });
    void sessionSync.current.flush();
  };
  useEffect(() => {
    const listedNow = Object.fromEntries(Object.entries(listedUrls).filter(([k]) => listStatus[Number(k)] === "listed"));
    const build = (): SessionSnapshot => ({
      step,
      // Mid-pick, the photos that are ready so far count too.
      photos: staged.current ? [...photos, ...staged.current.photos] : photos,
      partialPick: staged.current ? { ready: photos.length + staged.current.photos.length, total: photos.length + staged.current.total } : partialPick,
      serverFinish,
      groups,
      results,
      customPrices,
      customFloors,
      customSkus,
      draftIds,
      heavyItems,
      storeCategoryChoice,
      listedUrls: listedNow,
      costs,
      queueDecisions,
      listErrors: Object.fromEntries(Object.entries(listErrors).filter(([k]) => listStatus[Number(k)] === "error")),
      skuByPhoto: skuByPhoto.current,
      skuCardInfo,
      cardPosition: cardPosRef.current,
      sessionId: sessionIdRef.current,
      savedAt: Date.now(),
      serverBatchId: serverBatchId.current,
      backstopKeys: [...backstopKeys.current],
      handedOff: [...handedOff.current],
    });
    buildSnapshot.current = build;
    if (!recoveryHydrated.current || serverTook.current) return;
    if (photos.length === 0) { recoveryLatest.current = null; return; } // batch cleared: never write an old one back
    recoveryLatest.current = build;
    // The server copy (no work lost, Dec 2026): same data, photo links
    // instead of photo files, at most every 3 s. Not after the batch was
    // closed (finished / handed to the server / discarded).
    const sid = sessionIdRef.current;
    sessionPayload.current = () => {
      const snap = build();
      return { state: toServerSnapshot(snap), doneKeys: doneKeysOf(snap.results), step: snap.step, itemCount: snap.groups.length, savedAt: snap.savedAt ?? Date.now() };
    };
    if (!sessionClosed.current) sessionSync.current.schedule(sid, sessionPayload.current);
    if (recoveryWriteTimer.current === null) {
      recoveryWriteTimer.current = window.setTimeout(() => { recoveryWriteTimer.current = null; flushRecovery.current(); }, 750);
    }
  }, [step, photos, groups, results, customPrices, customFloors, customSkus, draftIds, heavyItems, storeCategoryChoice, listedUrls, listStatus, listErrors, costs, serverHandoff, queueDecisions, partialPick, serverFinish, skuCardInfo]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      flushStaged();
      flushRecovery.current();
      if (editDirty.current.size) runEditSyncRef.current();
    };
    const onLeave = () => { flushStaged(); flushRecovery.current(); if (editDirty.current.size) runEditSyncRef.current(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
      flushRecovery.current(); // leaving the page inside the app
      leavePage.current();
    };
  }, []);

  // The AI's price for item i (live comps, else the built-in estimate).
  function suggestionFor(i: number): PriceSuggestion {
    const r = results[i];
    return (r?.pricing && !r.pricing.noData ? r.pricing : null) ??
      getPriceSuggestion(r?.condition, Boolean(r?.flaws && r.flaws.trim().length > 0), heavyItems[i] ?? estimateIsHeavy(r?.itemType, r?.material), r?.itemType, r?.size, defaultShippingMode);
  }
  function priceTextFor(i: number, s: PriceSuggestion = suggestionFor(i)): string {
    return customPrices[i] !== undefined ? customPrices[i] : moneyText(s.suggestedPrice > 0 ? s.suggestedPrice : null);
  }
  // Speed plan P1-6: every item gets a Best Offer floor at Sel's % (80) of
  // the price on screen (it follows the price until he types a floor),
  // never under what he paid.
  function floorTextFor(i: number, s: PriceSuggestion = suggestionFor(i)): string {
    if (customFloors[i] !== undefined) return customFloors[i];
    const price = parseMoneyText(priceTextFor(i, s));
    const cost = costs[i] ? parseMoneyText(costs[i]) : null;
    return moneyText(floorFromPercent(price, floorPercentFor(speed, results[i]?.itemType), cost));
  }
  function priceCheckFor(i: number, s?: PriceSuggestion) {
    const sug = s ?? suggestionFor(i);
    return checkPriceAndFloor(priceTextFor(i, sug), floorTextFor(i, sug));
  }

  // Everything keyed by item POSITION (item #1, #2…). Nov 25, 2026 bug:
  // none of this was cleared between batches, so the first item of a new
  // batch inherited the first item of an earlier/recovered batch's store
  // category ("Outerwear & Coats" on a polo) — and could have inherited its
  // price, SKU or "Saved" lock too. Cleared on every new batch.
  const analyzedGroups = useRef<number[][] | null>(null);
  function resetPerItemState() {
    setSaveStatus({});
    setSaveErrors({});
    setPhotoUploadWarnings({});
    setDraftIds({});
    setListStatus({});
    setListErrors({}); setDupMatches({}); setDupDismissed({}); dupChecked.current = {};
    setListMissingAspects({});
    setListStoreCategoryWarnings({});
    setListFieldErrors({});
    setCheckStatus({});
    setListedUrls({});
    setCustomPrices({});
    setShowAllDone(false);
    setCustomFloors({});
    setExpandedCards({});
    setScheduledFor({});
    setQueueDecisions({});
    setCosts({});
    setCustomSkus({});
    setSkuNotes({});
    setSkuShift(null);
    setHeavyItems({});
    setStoreCategoryChoice({}); coverChosen.current = new Set();
    setStoreCategoryPickerOpen(null);
    setSelected({});
    setRetrying({});
    setRetryingPricing({});
    setLotOf({});
    autoSavedForIndex.current = new Set();
    autoSavingForIndex.current = new Set();
    draftIdRef.current = {};
    editDirty.current.clear();
    saveChain.current = {};
    autoSaveTries.current = {};
    editSyncTries.current = {};
    listedRef.current = {};
    removedRef.current = {};
    draftUpdatedAt.current = {};
    analyzedGroups.current = null;
    aiSnapshots.current = {};
    touchedFields.current = {};
  }

  async function discardRecoveredBatch() {
    // Review item 19: say what would be lost before clearing the screen.
    const unsaved = results.filter((r, i) => !r.error && !draftIds[i]).length;
    const ok = await confirmAction({
      title: "Start fresh?",
      message: unsaved > 0
        ? `${unsaved} item${unsaved === 1 ? " isn't a draft" : "s aren't drafts"} yet and will be cleared from this screen. Items already saved stay in Drafts.`
        : "Every item is already saved in Drafts, so nothing is lost. This just clears the screen.",
      confirmLabel: "Start fresh",
      cancelLabel: "Keep this batch",
      destructive: unsaved > 0,
    });
    if (!ok) return;
    void dropRecovery();
      setRecoveredBatch(false);
      setStep("upload");
      resetUploadState();
      revokePreviews();
      setPhotos([]);
      setGroups([]);
      setResults([]);
      setSkuCardInfo({});
      resetPerItemState();
  }

  // Any edit to an item: a confirmed "Saved" becomes "Backed up" again (the
  // edit isn't in the draft yet), and old eBay field errors are cleared.
  function markEdited(i: number) {
    delete editSyncTries.current[i];
    queueEditSync(i);
    // An edit restarts the auto-list wait (it is re-checked with eBay first).
    editGen.current[i] = (editGen.current[i] ?? 0) + 1;
    dropServerAutoList(i);
    setAutoListAt((prev) => (i in prev ? (() => { const n = { ...prev }; delete n[i]; return n; })() : prev));
    setSaveStatus((prev) => (prev[i] === "saved" ? { ...prev, [i]: statusAfterEdit(prev[i])! } : prev));
    setCheckStatus((prev) => (prev[i] ? (() => { const n = { ...prev }; delete n[i]; return n; })() : prev));
  }

  useEffect(() => {
    const hasRecoverableWork = results.some((result, index) =>
      !result.pending && !result.error && saveStatus[index] !== "saved" && saveStatus[index] !== "auto"
    );
    if (!hasRecoverableWork) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [results, saveStatus]);

  // "Add a photo to this item" during review — lets someone patch in a
  // shot they missed on the first upload without starting the whole
  // batch over. One shared hidden input; addPhotoTargetGroup remembers
  // which group's "+" tile was tapped so the picker's result lands there.
  const addPhotoInput = useRef<HTMLInputElement | null>(null);
  const [addPhotoTargetGroup, setAddPhotoTargetGroup] = useState<number | null>(null);

  // A one-slot undo for the review screen's delete buttons (a whole item
  // or a single photo) — snapshot the groups layout right before the
  // destructive edit so an accidental tap has a way back. Only ever
  // holds the most recent removal; a second delete just replaces it.
  // Dec 17 (Sel, full Select): every change on the review can be undone, many
  // steps back. Each entry is the layout right before a change.
  type UndoEntry = { groups: number[][]; customSkus: Record<number, string>; skuByPhoto: Record<number, string>; takenOff: number[]; label: string };
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [undoToastAt, setUndoToastAt] = useState(0);
  // Photos taken off their item (the "Taken off" tray; Put back returns them).
  const [takenOff, setTakenOff] = useState<number[]>([]);
  // Select mode: one item at a time; picked photos in tap order.
  const [selectItem, setSelectItem] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [selectMore, setSelectMore] = useState(false);
  // The ⋯ menu on an item's header (Split by look, Join, Delete).
  const [itemMenu, setItemMenu] = useState<number | null>(null);
  const pickAnchor = useRef<number | null>(null);
  const longPress = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({ timer: null, fired: false });
  useEffect(() => {
    if (!undoToastAt) return;
    const t = setTimeout(() => setUndoToastAt(0), 10_000);
    return () => clearTimeout(t);
  }, [undoToastAt]);

  // This page doesn't render <BottomNav />, which is where the same
  // 75%-of-cap warning normally lives -- show it directly here instead,
  // since this is exactly where AI calls actually happen. See
  // src/lib/use-ai-usage-warning.ts.
  const { showWarning: showUsageWarning, message: usageWarningMessage } = useAiUsageWarning();

  // Checked once on load (not blocking anything) so a seller who isn't
  // connected to eBay finds out before spending an hour uploading/
  // reviewing a batch, not after clicking "List on eBay" on item 30 --
  // that discovery used to only happen at listing time, and reconnecting
  // then is a full-page OAuth redirect that loses all of this page's
  // in-memory review state. null = still checking, so the banner below
  // stays hidden rather than flashing a false "not connected" on load.
  const [ebayConnected, setEbayConnected] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/settings/speed")
      .then((r) => r.json())
      .then((data: { settings?: unknown; autoListLive?: boolean }) => { setSpeed(parseSpeedSettings(data?.settings)); setAutoListLive(data?.autoListLive === true); })
      .catch(() => {});
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        setAutoDetectDividers(!!data.autoDetectItemDividers);
        setAiStoreCategorySuggestions(!!data.aiStoreCategorySuggestions);
        if (data.defaultShippingMode === "calculated") setDefaultShippingMode("calculated");
      })
      .catch(() => {});
    fetch("/api/ebay/store-categories")
      .then((r) => r.json())
      .then((data) => setStoreCategories(Array.isArray(data.categories) ? data.categories : []))
      .catch(() => {});
    fetch("/api/ebay/connection-status")
      .then((r) => r.json())
      .then((data) => setEbayConnected(!!data.connected))
      .catch(() => {}); // Unknown on failure -- stays null, banner stays hidden rather than guessing.
  }, []);

  // Toggles photoIndex as the SKU/number photo that ends the current item
  // on the upload screen. Any non-empty manualDividers set makes
  // handleGroupPhotos skip AI grouping entirely, and every tapped photo is
  // excluded from its item's listing photos -- see
  // buildGroupsFromManualDividers above.
  function toggleDivider(photoIndex: number) {
    setManualDividers((prev) => {
      const next = new Set(prev);
      if (next.has(photoIndex)) next.delete(photoIndex);
      else next.add(photoIndex);
      return next;
    });
    setNewItemStarts((prev) => { const n = new Set(prev); n.delete(photoIndex); return n; });
  }

  function toggleNewItemStart(photoIndex: number) {
    setNewItemStarts((prev) => {
      const next = new Set(prev);
      if (next.has(photoIndex)) next.delete(photoIndex);
      else next.add(photoIndex);
      return next;
    });
    setManualDividers((prev) => { const n = new Set(prev); n.delete(photoIndex); return n; });
  }

  // Prepares picked photos a few at a time (not all at once -- 500
  // full-size camera photos decoded together can exhaust phone memory).
  // Photo numbers start at `start`; one that can't be read is left out (it
  // used to throw away the whole pick, and the next pick then reused its
  // numbers with the wrong uploads behind them).
  // SKU cards are looked for WHILE the photos get ready (Dec 22, 2026): each
  // finished part of 15 is sent right away, two at a time, one try each. The
  // normal search uses these answers and asks only for what's missing, so a
  // failed or outdated one costs nothing but its own call. Keyed by the exact
  // photos in the part: any change to the batch simply doesn't match.
  type EarlyMarkers = { index: number; code: string }[] | null;
  const earlyCards = useRef<{ parts: Map<string, Promise<EarlyMarkers>>; ctl: AbortController; failed: boolean }>({ parts: new Map(), ctl: new AbortController(), failed: false });
  const earlyLimiter = useRef(createLimiter(2));
  const partKey = (part: ReadonlyArray<{ previewUrl: string }>) => part.map((p) => p.previewUrl).join("|");
  const earlyCardsOn = useRef(false);
  useEffect(() => {
    earlyCardsOn.current = cardsForBatch && speed.autoStart && !anyManualMarks && !cameraOpen && !handoff;
  }, [cardsForBatch, speed.autoStart, anyManualMarks, cameraOpen, handoff]);
  function dropEarlyCards() {
    earlyCards.current.ctl.abort();
    earlyCards.current = { parts: new Map(), ctl: new AbortController(), failed: false };
  }
  function searchCardsEarly(part: Array<{ photo: SlotImage; sharp: Blob | null }>) {
    const run = earlyCards.current;
    if (!earlyCardsOn.current || run.failed || !isOnline() || part.some((p) => !p.sharp)) return;
    run.parts.set(partKey(part.map((p) => p.photo)), earlyLimiter.current.run(async () => {
      if (run.failed || run.ctl.signal.aborted || !earlyCardsOn.current) return null;
      try {
        const images = await Promise.all(part.map(async (p) => ({ data: await blobToBase64(p.sharp!), mediaType: "image/jpeg" })));
        const data = await apiFetch<{ markers?: { index: number; code: string }[] }>("/api/detect-item-dividers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ images, fingerprint: false }),
          signal: run.ctl.signal,
          timeoutMs: DIVIDER_CHUNK_TIMEOUT_MS,
        });
        if (!data?.markers) throw new Error("no answer");
        return data.markers;
      } catch {
        run.failed = true; // weak signal or a limit: leave it to the normal search
        return null;
      }
    }));
  }

  async function compressFiles(fileArray: File[], start: number, times?: Array<number | null>, findCards = false): Promise<{ photos: SlotImage[]; failed: number }> {
    const t = timingsRef.current;
    const gen = uploadGen.current;
    const photosReady: SlotImage[] = [];
    // Upload starts the moment each photo has its number (was: after all of them).
    let part: Array<{ photo: SlotImage; sharp: Blob | null }> = [];
    const number = createNumberer<{ photo: SlotImage; sharp: Blob | null }>(start, (idx, item) => {
      photosReady.push(item.photo);
      if (gen !== uploadGen.current) return;
      startBackgroundUploads([{ idx, photo: item.photo }]);
      stagePhoto(item.photo);
      if (!findCards) return;
      part.push(item);
      if (part.length === GROUPING_CHUNK_SIZE) { searchCardsEarly(part); part = []; }
    });
    let failed = 0;
    await mapLimit(fileArray, COMPRESS_CONCURRENCY, (file, k) =>
      timed(t, "compress", async () => {
        if (gen !== uploadGen.current) return; // batch cleared meanwhile
        try {
          // EXIF time must be read from the original file (the canvas drops it).
          // One decode -> <= 1600 px -> auto-fix on the same pixels -> one JPEG Blob
          // (speed plan P1-5). Settings → Photos → Auto-fix stays respected.
          const [px, takenAt] = await Promise.all([processPhoto(file, { fix: photoFixOn.current, thumbDim: THUMB_DIMENSION, ...(findCards ? { sharpDim: MARKER_SEARCH_DIM } : {}) }), times ? times[k] : readCaptureTimeMs(file)]);
          const photo = {
            mediaType: "image/jpeg", blob: px.blob, previewUrl: trackUrl(URL.createObjectURL(px.blob)), takenAt, fileTime: file.lastModified || null,
            ...(px.original ? { originalBlob: px.original } : {}), coverScore: px.score, hash: px.hash,
            pid: crypto.randomUUID(), srcSize: file.size,
            ...(px.thumb ? { thumbBlob: px.thumb, thumbUrl: trackUrl(URL.createObjectURL(px.thumb)) } : {}),
          } as SlotImage;
          number(k, { photo, sharp: px.sharp ?? null });
          if (gen === uploadGen.current) intake.ready(k, photo.thumbUrl ?? photo.previewUrl);
        } catch (err) {
          console.error("Photo couldn't be read:", (err as Error).message);
          failed++;
          number(k, null);
          if (gen === uploadGen.current) intake.ready(k, undefined);
        }
      })
    );
    if (part.length && gen === uploadGen.current) searchCardsEarly(part); // the last, shorter part
    t.photos += photosReady.length;
    bumpTimings();
    return { photos: photosReady, failed };
  }
  const unreadNote = (n: number) => `${n} photo${n === 1 ? "" : "s"} couldn't be read and ${n === 1 ? "was" : "were"} left out. ${n === 1 ? "It's" : "They're"} still in your camera roll.`;

  function resetUploadState() {
    uploadGen.current++;
    dropEarlyCards();
    staged.current = null;
    endIntake(); // a pick still coming in belonged to the batch being cleared
    batchKey.current = Date.now().toString(36);
    uploadedPhotoUrls.current = {};
    uploadedOriginalUrls.current = {};
    originalUploads.current = new Set();
    uploadPromises.current = {};
    failedUploads.current = new Set();
    setUploadProgress({ done: 0, failed: 0, total: 0 });
    timingsRef.current = newTimings();
    bumpTimings();
  }

  // Starts uploading photos right away, in the background. Each upload is
  // retried (3 tries) and failures are not fatal: save retries any photo
  // that still has no URL, and analysis sends it inline instead.
  function startBackgroundUploads(items: { idx: number; photo: SlotImage }[]) {
    // Offline (Phase 3): don't burn the retries; these stay queued and
    // the "online" listener below uploads them when the signal is back.
    if (!isOnline()) return;
    const fresh = items.filter(({ idx }) => !(idx in uploadPromises.current) && !uploadedPhotoUrls.current[idx]);
    if (fresh.length === 0) return;
    const gen = uploadGen.current;
    // A photo that failed before is tried again, not a new one.
    const again = fresh.filter(({ idx }) => failedUploads.current.delete(idx)).length;
    setUploadProgress((p) => ({ ...p, failed: Math.max(0, p.failed - again), total: p.total + fresh.length - again }));
    for (const { idx, photo } of fresh) {
      // Each try waits for its own turn (Dec 30): on a weak signal the lanes
      // drop to one, and tries that already held a lane must give it back.
      const promise = retry(() => uploadLimiter.current
        .run(async () => {
          await whenUploadsAllowed(); // a pause isn't a slow upload
          if (gen !== uploadGen.current) return undefined;
          if (uploadedPhotoUrls.current[idx]) return uploadedPhotoUrls.current[idx];
          // Step timing (Settings → App health): each try of each photo.
          const upStart = Date.now();
          const paced = (ok: boolean) => {
            reportTiming("upload", Date.now() - upStart, ok);
            uploadLimiter.current.setLimit(uploadPace.current(Date.now() - upStart, ok));
          };
          try {
            const u = await timed(timingsRef.current, "upload", () => uploadThumbnail(uploadSource(photo), { key: photoKey(batchKey.current, idx) }));
            paced(!!u);
            return u;
          } catch (e) {
            paced(false);
            throw e;
          }
        }), 3)
        .then((url) => {
          if (gen !== uploadGen.current || !url) return undefined;
          uploadedPhotoUrls.current[idx] = url;
          left.current?.setUrl(idx, url);
          // Still getting the rest of a big pick ready: this one's full picture can go now.
          const st = staged.current;
          if (st && st.total > KEEP_FULL_PHOTOS_MAX && st.photos.includes(photo) && photo.thumbUrl) {
            const old = photo.previewUrl;
            photo.url = url;
            photo.blob = undefined;
            photo.previewUrl = url;
            if (old.startsWith("blob:")) { previewUrls.current.delete(old); URL.revokeObjectURL(old); }
          }
          // Big batch: the full picture goes as soon as it's uploaded (an auto-fixed photo's original a bit later).
          const free = !st && photosForRetry.current.length > KEEP_FULL_PHOTOS_MAX && !lookingAtPhoto.current && photosForRetry.current[idx]?.blob === photo.blob && !!photo.blob && !!photo.thumbUrl;
          setPhotos((prev) => (prev[idx] && !prev[idx].url ? prev.map((p, i) => (i === idx ? { ...p, url, ...(free ? { blob: undefined, previewUrl: url } : {}) } : p)) : prev));
          if (free && photo.previewUrl.startsWith("blob:")) window.setTimeout(() => { previewUrls.current.delete(photo.previewUrl); URL.revokeObjectURL(photo.previewUrl); }, 1000);
          setUploadProgress((p) => ({ ...p, done: p.done + 1 }));
          bumpTimings();
          return url;
        })
        .catch((err) => {
          console.error("Background photo upload failed:", (err as Error).message);
          if (gen === uploadGen.current) {
            delete uploadPromises.current[idx];
            failedUploads.current.add(idx);
            setUploadProgress((p) => ({ ...p, failed: p.failed + 1 }));
          }
          return undefined;
        });
      uploadPromises.current[idx] = promise;
    }
  }

  // Back online -> upload everything that was waiting (offline capture).
  useEffect(() => {
    const update = () => {
      const now = isOnline();
      setOnline(now);
      if (!now) return;
      const list = photosForRetry.current;
      const idxs = photosNeedingUpload(list, uploadedPhotoUrls.current, uploadPromises.current);
      if (idxs.length) startBackgroundUploads(idxs.map((idx) => ({ idx, photo: list[idx] })));
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const t = window.setTimeout(update, 0);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- listeners read refs only
  }, []);

  // The photo's storage URL: already uploaded, or wait (bounded) for its
  // in-flight background upload. Never starts a new upload.
  async function waitForPhotoUrl(idx: number, maxWaitMs = UPLOAD_WAIT_MS): Promise<string | undefined> {
    const known = uploadedPhotoUrls.current[idx] ?? photos[idx]?.url;
    if (known) return known;
    const pending = uploadPromises.current[idx];
    if (!pending) return undefined;
    return Promise.race([pending, new Promise<undefined>((r) => setTimeout(() => r(undefined), maxWaitMs))]);
  }

  // One photo from the in-app camera: appended (never replaces the batch),
  // uploaded right away, and the first photo of each item is marked
  // "New item starts here" -- so grouping is exact and needs no AI.
  function addCameraShot(shot: CapturedShot) {
    if (photoCountRef.current >= MAX_PHOTOS) return;
    const idx = photoCountRef.current++;
    if (idx === 0) {
      timingsRef.current = newTimings();
      setUploadProgress({ done: 0, failed: 0, total: 0 });
      startSession();
    }
    sessionRef.current.photos++;
    let blob: Blob | undefined = shot.blob;
    if (!blob) { try { blob = dataUrlToBlob(shot.dataUrl); } catch { blob = undefined; } }
    const photo: SlotImage = {
      ...(blob ? { blob, previewUrl: trackUrl(URL.createObjectURL(blob)) } : { data: shot.dataUrl.split(",")[1], previewUrl: shot.dataUrl }),
      mediaType: "image/jpeg",
      takenAt: shot.takenAt,
      fileTime: shot.takenAt,
    };
    setPhotos((prev) => [...prev, photo]);
    if (shot.newItem) { setNewItemStarts((prev) => new Set(prev).add(idx)); camStarts.current.add(idx); }
    if (shot.card) {
      // Speed plan Phase 3: the SKU card -- never a listing photo; its number becomes the SKU.
      setManualDividers((prev) => new Set(prev).add(idx));
      camCards.current.add(idx);
      camCardOwner.current.set(idx, shot.card);
      if (blob) void readCardSku(idx, blob);
    }
    startBackgroundUploads([{ idx, photo }]);
    preAnalyzeFinished(idx + 1, photo);
  }

  // ---- Speed plan Phase 3: analyse while shooting ----
  const camCards = useRef<Set<number>>(new Set());
  const camStarts = useRef<Set<number>>(new Set());
  const camCardOwner = useRef<Map<number, "prev" | "next">>(new Map());
  const camCardSku = useRef<Record<number, string>>({});
  // Results computed while the camera was still open, by groupKey.
  const preAnalyzed = useRef<Map<string, Promise<{ results?: AiResult[]; error?: string }>>>(new Map());
  const preLimiter = useRef(createLimiter(2));
  // Early analyses not started yet: Analyze takes those over itself (6 at a
  // time) instead of waiting in this slow line of 2.
  const preNotStarted = useRef<Map<string, () => void>>(new Map());
  function queueEarly(key: string, run: () => Promise<{ results?: AiResult[]; error?: string }>) {
    let skip = false;
    // Registered BEFORE run(): the limiter may start the job at once, which
    // must clear this entry (else Analyze thinks it never started and asks
    // the AI a second time).
    const skipIt = () => { skip = true; preNotStarted.current.delete(key); };
    preNotStarted.current.set(key, skipIt);
    const p = preLimiter.current.run(() => {
      if (preNotStarted.current.get(key) === skipIt) preNotStarted.current.delete(key);
      return skip ? Promise.resolve({ error: "skipped" }) : run();
    });
    preAnalyzed.current.set(key, p);
    return p;
  }
  const camPhotos = useRef<SlotImage[]>([]);

  async function readCardSku(idx: number, blob: Blob) {
    try {
      const url = URL.createObjectURL(blob);
      const t = await resizeFromDataUrl(url, THUMB_DIMENSION * 2, 0.7).finally(() => URL.revokeObjectURL(url));
      const data = await apiFetch<{ markers?: { index: number; code: string }[] }>("/api/detect-item-dividers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images: [{ data: t.dataUrl.split(",")[1], mediaType: t.mediaType }] }),
      });
      const code = data.markers?.[0]?.code?.replace(/[^A-Za-z0-9]/g, "").slice(0, 50);
      if (code) camCardSku.current[idx] = code;
    } catch {
      /* no SKU read: the item just stops for a look */
    }
  }

  /** Items finished while shooting start their analysis now (2 at a time). */
  function preAnalyzeFinished(total: number, newest?: SlotImage) {
    if (newest) camPhotos.current[total - 1] = newest;
    for (const g of finishedGroups(camCards.current, camStarts.current, total)) {
      const key = groupKey(g);
      if (preAnalyzed.current.has(key)) continue;
      queueEarly(key, () => analyzeItem(g, camPhotos.current));
    }
  }

  // Analyse while checking the groups (Dec 2026): once the group review has
  // been still for 2 s, every group starts its analysis in the background
  // (2 at a time). Tapping Analyze then uses these answers; a group that was
  // merged or split since is simply analysed again (its key changed).
  useEffect(() => {
    if (step !== "review" || groups.length === 0) return;
    // A merge or split changed some groups: their old analyses that haven't
    // started yet are dropped (no AI spent on groups that no longer exist).
    const current = new Set(groups.map((g) => groupKey(g)));
    for (const [key, skip] of [...preNotStarted.current]) {
      if (!current.has(key)) { skip(); preAnalyzed.current.delete(key); }
    }
    const t = window.setTimeout(() => {
      // Only the first few: a merge or split restarts a group's analysis, and
      // Analyze itself runs 6 at a time, so queueing all of them only slows it.
      for (const g of groups.slice(0, REVIEW_PREANALYZE_MAX)) {
        if (!g.length) continue;
        const key = groupKey(g);
        if (preAnalyzed.current.has(key)) continue;
        const p = queueEarly(key, () => analyzeItem(g));
        // A failed early answer is dropped, so Analyze asks again.
        void p.then((d) => { if (!d?.results?.[0] || d.results[0].error) preAnalyzed.current.delete(key); }, () => preAnalyzed.current.delete(key));
      }
    }, REVIEW_PREANALYZE_DELAY_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- analyzeItem reads the current photos
  }, [step, groups]);

  // Camera "Done": once every shot has landed, group from the camera's own
  // marks and (when every item has its SKU, or no cards were used) go
  // straight to analysis -- items finished earlier are already analysed.
  useEffect(() => {
    if (!cameraFinishing || photos.length < photoCountRef.current) return;
    const t = window.setTimeout(() => {
      setCameraFinishing(false);
      const total = photos.length;
      autoTriedFor.current = total; // the camera's own marks decide; no card search needed
      const raw = finishedGroups(camCards.current, camStarts.current, total, true);
      if (!raw.length) return;
      skuByPhoto.current = {};
      let missing = 0;
      for (const g of raw) {
        const card = cardFor(g, camCardOwner.current);
        const code = card !== null ? camCardSku.current[card] : undefined;
        if (code) for (const idx of g) skuByPhoto.current[idx] = code;
        else if (camCards.current.size) missing++;
      }
      const grouped = withCovers(raw, photos);
      groupsRef.current = grouped;
      setGroups(grouped);
      setManualDividers(new Set());
      setNewItemStarts(new Set());
      if (missing === 0 && speed.autoStart) void handleAnalyzeBatch(grouped);
      else {
        setGroupingNotices([missing ? `${missing} item${missing === 1 ? "" : "s"} without a readable SKU photo — check the groups, then Analyze.` : "Check the items, then Analyze."]);
        setStep("review");
      }
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the last shot lands
  }, [cameraFinishing, photos.length]);

  // The iPhone camera's full-size photo -> the same listing JPEG as camera-roll
  // photos (<= 1600 px, auto-fix if on), with its real capture time.
  async function prepareCameraPhoto(file: File): Promise<{ blob: Blob; takenAt: number | null }> {
    const [px, takenAt] = await Promise.all([processPhoto(file, { fix: photoFixOn.current }), readCaptureTimeMs(file)]);
    return { blob: px.blob, takenAt };
  }


  async function handleFilesSelected(files: FileList | File[] | null, opts: { keepScreenshots?: boolean } = {}) {
    if (!files || files.length === 0) return;
    // One pick at a time (Dec 2026 fix): a second pick while the first was
    // still preparing got the same photo numbers -- uploads skipped or
    // pointed at the wrong photo.
    if (pickBusy.current) { setError("Still preparing the last photos -- add more once they show up."); return; }
    setError(null);
    let picked = Array.from(files);
    const handed = describeFiles(picked);
    // Picked before the last batch finished opening: this is a new batch
    // (the restored one would replace these photos).
    if (!recoveryHydrated.current) freshStart.current = true;
    // On screen before anything is read: 200 files take a while to look at.
    beginIntake(picked.length);
    const startedAt = Date.now();
    const gen = uploadGen.current;
    const cleared = () => gen !== uploadGen.current; // "Start fresh" tapped meanwhile

    // Appends to whatever's already selected instead of replacing it --
    // re-opening the picker (a second album/folder, or the OS dialog
    // re-triggered) used to silently discard the whole first selection
    // with no warning, easy to not notice until grouping produced far
    // fewer items than expected. Marks already made stay put.
    const room = MAX_PHOTOS - photos.length;
    try {
      // Screenshots picked by mistake are left out (header read only, no AI).
      // A few files at a time: 200 at once held ~50 MB for nothing.
      const screen = { width: window.screen.width, height: window.screen.height, dpr: window.devicePixelRatio || 1 };
      const looked = await mapLimit(picked, PICK_READ_CONCURRENCY, async (f) => {
        const shot = !opts.keepScreenshots && (await isScreenshotFile(f, screen));
        return { shot, takenAt: shot ? null : await readCaptureTimeMs(f) };
      });
      if (cleared()) return;
      if (!opts.keepScreenshots) setLeftOutShots(picked.filter((_, k) => looked[k].shot));
      let pickedTimes = looked.filter((l) => !l.shot).map((l) => l.takenAt);
      picked = picked.filter((_, k) => !looked[k].shot);
      // The same photos picked again after a cut-off pick: only the missing ones are added.
      if (partialPick) {
        const before = picked.length;
        const again = picked.map((f, k) => alreadyPicked({ takenAt: pickedTimes[k], size: f.size }, photos));
        picked = picked.filter((_, k) => !again[k]);
        pickedTimes = pickedTimes.filter((_, k) => !again[k]);
        if (picked.length < before) intake.setTotal(Math.max(1, picked.length));
        if (picked.length === 0) { setPartialPick(null); return; }
      }
      if (picked.length === 0) return;
      // Shot order, not the picker's order (it can return photos shuffled,
      // which made SKU cards cut items in the wrong place).
      const order = captureOrder(pickedTimes, picked.map((f) => f.lastModified));
      const incoming = order.map((i) => picked[i]);
      const fileArray = incoming.slice(0, Math.max(room, 0));
      const times = order.slice(0, fileArray.length).map((i) => pickedTimes[i]);
      const skipped = incoming.length - fileArray.length;
      if (fileArray.length === 0) {
        setError(`This batch is already at the ${MAX_PHOTOS}-photo limit -- remove some photos before adding more.`);
        return;
      }
      if (fileArray.length !== handed.total) intake.setTotal(fileArray.length);
      const readMs = Date.now() - startedAt;

      if (photos.length === 0) {
        timingsRef.current = newTimings();
        setUploadProgress({ done: 0, failed: 0, total: 0 });
        startSession();
      }
      const startIndex = photos.length;
      staged.current = { photos: [], total: fileArray.length };
      const { photos: resized, failed } = await compressFiles(fileArray, startIndex, times, startIndex === 0);
      if (cleared()) return;
      if (resized.length === 0) throw new Error("none of them could be read. Pick them again.");
      if (left.current) leftPick.current = resized;
      staged.current = null;
      setPartialPick(null);
      setSortingStopped(false);
      sessionRef.current.photos += resized.length;
      photoCountRef.current = Math.max(photoCountRef.current, startIndex + resized.length);
      // Uploads that finished while the rest were preparing: keep their URL.
      setPhotos((prev) => [...prev, ...resized.map((p, k) => (!p.url && uploadedPhotoUrls.current[startIndex + k] ? { ...p, url: uploadedPhotoUrls.current[startIndex + k] } : p))]);
      startBackgroundUploads(resized.map((photo, k) => ({ idx: startIndex + k, photo }))); // no-op for ones already started
      // App health: what the phone hands over and how long our part takes.
      reportClientError("photos.picked", new Error(`${handed.total} photos picked: read in ${readMs} ms, ready in ${Math.round((Date.now() - startedAt) / 1000)} s`), { ...handed, readMs, readyMs: Date.now() - startedAt, failed }, "warning");
      const notes: string[] = failed > 0 ? [unreadNote(failed)] : [];
      // Surfaced, not silent: previously any photos past MAX_PHOTOS were
      // just dropped with the count line reading a smaller-than-expected
      // number and no explanation why.
      if (skipped > 0) {
        // The newest photos are the ones left out (shot order): say where the
        // next batch starts so the seller can pick the rest in one go.
        const next = order[fileArray.length];
        const ms = pickedTimes[next] ?? picked[next]?.lastModified ?? null;
        const when = ms ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
        notes.push(`Added the first ${resized.length} photos (a batch holds ${MAX_PHOTOS}). The last ${skipped} ${when ? `(taken from ${when} on) ` : ""}weren't added: make drafts from these, then start a new batch with the rest. The last item here may be cut short, so check it.`);
      }
      if (notes.length) setError(notes.join(" "));
    } catch (err) {
      if (!cleared()) setError(`Could not process photos: ${(err as Error).message}`);
    } finally {
      if (left.current) {
        leftPick.current = staged.current?.photos ?? leftPick.current;
        left.current.pickDone();
      }
      if (!cleared()) staged.current = null;
      // Same update as setPhotos: the previews hand over to the real grid.
      if (!cleared()) endIntake();
    }
  }

  // Adds photos straight into an existing group during review — for a
  // shot that got left off the camera roll selection or just missed on
  // the first pass. Appended to `photos` rather than replacing it like
  // handleFilesSelected above, since the rest of the batch is already
  // grouped and must stay put.
  // Photos picked from the bottom-nav "+" sheet start immediately.
  useEffect(() => {
    const files = takePendingPhotos("batch");
    if (files.length > 0 || new URLSearchParams(window.location.search).get("camera") === "1") freshStart.current = true;
    if (files.length > 0) void handleFilesSelected(files);
    // Home / "+" -> "Take photos": open the in-app camera right away.
    else if (new URLSearchParams(window.location.search).get("camera") === "1") {
      window.history.replaceState(window.history.state, "", "/batch-upload");
      setCameraOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on arrival
  }, []);

  async function handleAddPhotosToGroup(gIdx: number, files: FileList | File[] | null) {
    if (!files || files.length === 0) return;
    if (pickBusy.current) { setError("Still preparing the last photos -- add more once they show up."); return; }
    setError(null);

    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      setError(`This batch is already at the ${MAX_PHOTOS}-photo limit.`);
      return;
    }
    const incoming = Array.from(files);
    const fileArray = incoming.slice(0, room);
    const skipped = incoming.length - fileArray.length;
    beginIntake(fileArray.length);
    const gen = uploadGen.current;
    // Items can be split or joined while the photos get ready: find the item
    // again by a photo in it, not by its place in the list.
    const anchor = groups[gIdx]?.[0];

    try {
      const startIndex = photos.length;
      const { photos: resized, failed } = await compressFiles(fileArray, startIndex);
      if (gen !== uploadGen.current) return;
      if (resized.length === 0) throw new Error("it couldn't be read. Pick it again.");
      photoCountRef.current = Math.max(photoCountRef.current, startIndex + resized.length);
      const newIndices = resized.map((_, k) => startIndex + k);
      // Uploads that finished while the rest were preparing: keep their URL.
      setPhotos((prev) => [...prev, ...resized.map((p, k) => (!p.url && uploadedPhotoUrls.current[startIndex + k] ? { ...p, url: uploadedPhotoUrls.current[startIndex + k] } : p))]);
      startBackgroundUploads(resized.map((photo, k) => ({ idx: startIndex + k, photo })));
      setGroups((prev) => {
        const next = prev.map((g) => [...g]);
        const found = anchor === undefined ? -1 : next.findIndex((g) => g.includes(anchor));
        const at = found >= 0 ? found : Math.min(gIdx, next.length - 1);
        if (at < 0) return prev;
        next[at] = [...next[at], ...newIndices];
        return next;
      });
      // On the results screen the item's draft gets the new photos too.
      if (step === "results") markEdited(gIdx);
      if (failed > 0) setError(unreadNote(failed));
      if (skipped > 0) {
        setError(`Added ${fileArray.length} photo${fileArray.length === 1 ? "" : "s"} -- ${skipped} more couldn't fit under the ${MAX_PHOTOS}-photo batch limit and ${skipped === 1 ? "was" : "were"} skipped.`);
      }
    } catch (err) {
      if (gen === uploadGen.current) setError(`Could not add photo: ${(err as Error).message}`);
    } finally {
      if (gen === uploadGen.current) endIntake();
    }
  }

  async function handleRetryAllFailed() {
    const failedIndices = results
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.error)
      .map(({ i }) => i);

    // A few at a time (was one by one): after a rate limit, 20 failed items
    // come back several times faster. handleRetry only uses functional
    // state updates, so parallel retries can't overwrite each other.
    let cursor = 0;
    async function worker() {
      while (cursor < failedIndices.length) {
        const i = failedIndices[cursor++];
        await handleRetry(i);
      }
    }
    await Promise.all(Array.from({ length: Math.min(RETRY_CONCURRENCY, failedIndices.length) }, () => worker()));
  }

  // Out of AI credit (Dec 13, 2026): while this page is open, one item is
  // tried every minute and right when the seller comes back from adding
  // credit; once it works, the rest follow. Free: a call with no credit fails
  // at once without using any. The timer hangs on "is anything waiting", not
  // on `results`: every edit used to start the wait over (Dec 30, 2026: two
  // items sat unread for 20 minutes while the seller worked on the others).
  const creditProbe = useRef(false);
  const handleRetryRef = useRef<(index: number) => Promise<string | null>>(async () => null);
  const creditWaiting = results.filter((r) => looksOutOfCredit(r?.error)).length;
  const waitingForCredit = creditWaiting > 0;
  const retryingRef = useRef(retrying);
  useEffect(() => { retryingRef.current = retrying; }, [retrying]);
  useEffect(() => {
    if (!waitingForCredit) return;
    const probe = async () => {
      if (creditProbe.current || document.visibilityState !== "visible") return;
      if (Object.values(retryingRef.current).some(Boolean)) return; // the seller just tapped Retry
      const waiting = resultsRef.current.map((r, i) => (looksOutOfCredit(r?.error) ? i : -1)).filter((i) => i >= 0);
      if (!waiting.length) return;
      creditProbe.current = true;
      try {
        if (await handleRetryRef.current(waiting[0])) return;
        let cursor = 1;
        const worker = async () => { while (cursor < waiting.length) await handleRetryRef.current(waiting[cursor++]); };
        await Promise.all(Array.from({ length: Math.min(RETRY_CONCURRENCY, waiting.length - 1) }, () => worker()));
      } finally {
        creditProbe.current = false;
      }
    };
    const onBack = () => void probe();
    const t = window.setInterval(onBack, CREDIT_PROBE_MS);
    document.addEventListener("visibilitychange", onBack);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onBack); };
  }, [waitingForCredit]);

  async function handleRetryFailedListings() {
    const failedIndices = results
      .map((r, i) => ({ r, i }))
      .filter(({ r, i }) => !r.error && !r.pending && listStatus[i] === "error")
      .map(({ i }) => i);
    if (failedIndices.length === 0) return;
    setListingAll(true);
    setListingAllProgress({ done: 0, total: failedIndices.length });

    // Durable record of this retry run, same as handleListAllOnEbay below
    // -- best-effort, see its own comment for why.
    let batchJobId: string | undefined;
    try {
      const jobData = await apiFetch<{ id?: string }>("/api/batch-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ totalItems: failedIndices.length }),
      });
      batchJobId = jobData.id;
      activeBatchJobIdRef.current = batchJobId ?? null;
    } catch {
      // Tracking only -- proceed untracked.
    }

    let cursor = 0;
    let done = 0;
    let retrySuccessCount = 0;
    async function worker() {
      while (cursor < failedIndices.length) {
        const index = failedIndices[cursor++];
        const succeeded = await handleListOnEbay(index, batchJobId);
        if (succeeded) retrySuccessCount++;
        done++;
        setListingAllProgress({ done, total: failedIndices.length });
      }
    }
    const concurrency = 2;
    await Promise.all(Array.from({ length: Math.min(concurrency, failedIndices.length) }, () => worker()));
    setListingAll(false);
    setListingAllProgress(null);
    const remainingFailures = failedIndices.length - retrySuccessCount;
    if (batchJobId) {
      void apiFetch(`/api/batch-jobs/${batchJobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed", completedItems: retrySuccessCount, failedItems: remainingFailures }),
      }).catch(() => {});
      activeBatchJobIdRef.current = null;
    }
    if (remainingFailures === 0) {
      setError(null);
    } else {
      setError(
        `${retrySuccessCount} failed listing${retrySuccessCount === 1 ? "" : "s"} recovered. ` +
        `${remainingFailures} still failed and can be retried below.`
      );
    }
  }

  async function handleSaveAllDrafts() {
    setSavingAll(true);
    const indices = results
      .map((_, i) => i)
      .filter((i) => !results[i].error && !results[i].pending && saveStatus[i] !== "saved");

    // Each item's save is just Supabase writes (a few photo uploads + one
    // drafts insert/update) — no eBay calls, so this can run at a higher
    // concurrency than the eBay-touching bulk actions below without
    // stressing anything but Supabase, which handles far more parallel
    // load than that. Used to save one item at a time; for a 40-item
    // batch that was 40 full round trips back-to-back before "Save all
    // drafts" ever finished.
    const SAVE_CONCURRENCY = 5;
    let successCount = 0;
    let cursor = 0;
    async function worker() {
      while (cursor < indices.length) {
        const i = indices[cursor++];
        const id = await handleSaveDraft(i);
        if (id) successCount++;
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(SAVE_CONCURRENCY, indices.length) }, () => worker())
    );
    setSavingAll(false);
    // Same "only clear once everything actually landed" rule
    // handleListAllOnEbay already uses -- without this, "Save all as
    // drafts" (one of the two headline bulk actions on this screen) never
    // cleared the recovery snapshot, so the seller's next new batch
    // opened to a stale "Recovered an unfinished batch" banner for a
    // batch that had actually already been fully saved.
    if (successCount === indices.length && !results.some((r) => r.error || r.pending)) {
      void dropRecovery();
    }
    // Move on to Drafts only when every save landed. A partial result stays
    // here, so the failed items (and their Retry) don't vanish.
    const stillFailed = indices.length - successCount;
    if (successCount > 0 && stillFailed === 0) setTimeout(() => router.push("/inventory?status=draft"), 1200);
    else if (stillFailed > 0) setError(`${successCount} saved, ${stillFailed} still couldn't be saved. They're below; tap Retry saving to try again.`);
  }

  // Grouping by the pauses between shots (no AI for clear pauses). Unclear
  // pauses get one small AI check each (the photos either side), run in
  // parallel. Returns null when times can't be used -> caller falls back.
  async function groupByTime(thumbFor: (idx: number) => Promise<Thumbnail>): Promise<{ groups: number[][]; aiChecks: number } | null> {
    const times = groupingTimes(photos);
    if (!times) return null;
    const plan = planTimeGroups(times);
    if (!plan.usable) return null;
    const answers: Record<number, boolean> = {};
    let aiChecks = 0;
    if (plan.unclear.length > 0) {
      setGroupingProgress(`Checking ${plan.unclear.length} unclear pause${plan.unclear.length === 1 ? "" : "s"} between photos…`);
      await mapLimit(plan.unclear, 3, async (gap) => {
        try {
          const images = await Promise.all([...gap.before, ...gap.after].map(thumbFor));
          const data = await apiFetch<{ groups?: number[][] }>("/api/group-photos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ images }),
          });
          aiChecks++;
          if (data.groups) answers[gap.k] = sameItemFromAiGroups(data.groups, gap.before.length);
        } catch {
          // Unanswered -> treated as a new item (easy to merge in review).
        }
      });
    }
    return { groups: resolveTimeGroups(plan, answers), aiChecks };
  }

  // Split self-check, step 2: a sharp AI look only where the free check
  // doubts a cut (a pause inside an item, photos on the wrong side of a
  // card). "Same item" from the AI drops a pause flag; a cut_off flag stays
  // (the shot timing alone is strong). Max 4 looks a batch; a failed look
  // keeps the flag. The AI never moves a photo.
  /** A SKU clashed with another draft: take the first free number after it (checked with the server). */
  async function takeNextFreeSku(i: number) {
    const base = Number(skuNotes[i]?.match(/SKU (\d+)/)?.[1]);
    if (!Number.isFinite(base)) return;
    const width = String(skuNotes[i]?.match(/SKU (\d+)/)?.[1] ?? "").length;
    const tries = Array.from({ length: 40 }, (_, k) => String(base + k + 1).padStart(width, "0"));
    try {
      const u = await apiFetch<{ used?: Array<{ sku: string }> }>(`/api/drafts/skus?codes=${tries.join(",")}`);
      const taken = new Set([...(u.used ?? []).map((x) => x.sku), ...Object.values(customSkus)]);
      const free = tries.find((t) => !taken.has(t));
      if (!free) return;
      markEdited(i); touchField(i, "sku");
      setCustomSkus((prev) => ({ ...prev, [i]: free }));
      setSkuNotes((n) => { const c = { ...n }; delete c[i]; return c; });
    } catch { /* leave it; the seller can type one */ }
  }

  /** Card photo of each group (the photo just after the group for "last" cards, just before for "first"). */
  function cardPhotoOf(group: number[] | undefined, position: "first" | "last", cards: Record<number, unknown>): number | undefined {
    if (!group?.length) return undefined;
    const at = position === "last" ? Math.max(...group) + 1 : Math.min(...group) - 1;
    return at in cards ? at : undefined;
  }

  // The batch's SKU cards as one run: cards that don't fit get a sharp
  // re-read (1024 px), then misreads are renumbered, never onto a SKU
  // another draft already holds. Any failure keeps the first reads.
  async function settleSkuRun(groups: number[][], sku: Record<number, string>, position: "first" | "last") {
    const reads = groups.map((_, k) => sku[k]);
    const cardSet: Record<number, true> = {};
    for (const m of markerSearch.current?.markers ?? []) cardSet[m.index] = true;
    const cardOf = groups.map((g) => cardPhotoOf(g, position, cardSet));
    const codes = [...reads];
    const sure: boolean[] = codes.map(() => false);
    const first = solveSkuRun(codes);
    const noRun = first.expected.every((e) => e === null);
    const recheck = groups.map((_, k) => k).filter((k) => cardOf[k] !== undefined && (noRun ? codes.length >= 3 : first.doubtful.includes(k) || first.fixed.some((f) => f.group === k) || !codes[k])).slice(0, 24);
    if (recheck.length) {
      try {
        const imgs = await mapLimit(recheck, 4, (k) => makeThumb(cardOf[k]!, 1024));
        const data = await withTimeout(
          apiFetch<{ cards?: Array<{ index: number; code: string; sure: boolean }> }>("/api/detect-item-dividers", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ images: imgs, read: true }),
          }),
          30_000,
          () => ({ cards: [] }),
        );
        for (const c of data.cards ?? []) {
          const k = recheck[c.index];
          if (k === undefined) continue;
          // Agrees with the first read = sure; otherwise the sharp read wins only when it's sure.
          if (c.code === codes[k]) sure[k] = true;
          else if (c.sure) { codes[k] = c.code; sure[k] = true; }
        }
      } catch { /* keep the first reads */ }
    }
    let used = new Set<string>();
    try {
      const ask = [...new Set([...codes, ...solveSkuRun(codes, { sure }).codes].filter(Boolean) as string[])];
      if (ask.length) {
        const u = await withTimeout(apiFetch<{ used?: Array<{ sku: string }> }>(`/api/drafts/skus?codes=${encodeURIComponent(ask.join(","))}`), 8000, () => ({ used: [] }));
        used = new Set((u.used ?? []).map((x) => x.sku));
      }
    } catch { /* checked again at save */ }
    const result = solveSkuRun(codes, { sure, used });
    const info: Record<number, { read: string; expected?: string; changed?: boolean; doubtful?: boolean }> = {};
    groups.forEach((_, k) => {
      const card = cardOf[k];
      if (card === undefined) return;
      info[card] = { read: reads[k] ?? "", expected: result.expected[k] ?? undefined, changed: (result.codes[k] ?? "") !== (reads[k] ?? ""), doubtful: result.doubtful.includes(k) };
    });
    setSkuCardInfo(info);
    const fixed = groups.map((_, k) => k).filter((k) => (result.codes[k] ?? "") !== (reads[k] ?? "")).map((k) => ({ group: k, from: reads[k] ?? "", to: result.codes[k] ?? "" }));
    return { codes: result.codes, fixed, doubtful: result.doubtful };
  }

  // A sharp "same item?" look (512 px) at flagged spots. It only ever CLEARS
  // a flag (the photos are the same piece) or confirms it: it never moves a
  // photo. Budget grows with the batch: 4, or 1 per 8 items, up to 30.
  function showSuspects(list: Array<Suspect & { id: number; text: string; ai?: "different" | "same" }>) {
    setSplitSuspects(list);
    if (list.length) setAutoPlacedPhotos((prev) => { const n = new Set(prev); for (const s of list) for (const p of s.photos) n.add(p); return n; });
  }

  // Learning (src/lib/split-check.ts learnedThresholds): each answer on a pause/cut flag.
  function teachGrouping(kind: string, outcome: "fine" | "fixed") {
    if (kind !== "pause_inside" && kind !== "cut_off") return;
    void fetch("/api/settings/speed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupFeedback: { kind, outcome } }) }).catch(() => {});
  }

  function dismissSuspect(id: number) {
    setSplitSuspects((prev) => {
      const s = prev.find((x) => x.id === id);
      if (s) setAutoPlacedPhotos((ap) => { const n = new Set(ap); for (const p of s.photos) n.delete(p); return n; });
      return prev.filter((x) => x.id !== id);
    });
  }

  function countGroupFix() {
    sessionRef.current.groupFixes = (sessionRef.current.groupFixes ?? 0) + 1;
  }

  // One-tap fix for a flagged spot (the item it was found in may have moved since).
  function applySuspectFix(id: number) {
    const s = splitSuspects.find((x) => x.id === id);
    if (!s?.fix) return;
    pushUndo("Spot fixed");
    exitSelect();
    const groupOf = (photo: number) => groups.findIndex((g) => g.includes(photo));
    if (s.fix.splitAt !== undefined) {
      const g = groupOf(s.fix.splitAt);
      if (g >= 0) splitGroupAt(g, s.fix.splitAt);
    } else if (s.fix.move) {
      const { photos: moving, to } = s.fix.move;
      const g = groupOf(moving[0]);
      const target = to === "next" ? g + 1 : g - 1;
      if (g < 0 || target < 0 || target >= groups.length) return;
      const code = customSkus[target] || groups[target].map((i) => skuByPhoto.current[i]).find(Boolean);
      for (const p of moving) { if (code) skuByPhoto.current[p] = code; else delete skuByPhoto.current[p]; }
      setGroups((prev) => {
        const next = prev.map((x) => x.filter((i) => !moving.includes(i)));
        next[target] = to === "next" ? [...moving, ...next[target]] : [...next[target], ...moving];
        return next;
      });
    }
    countGroupFix();
    teachGrouping(s.kind, "fixed");
    dismissSuspect(id);
  }

  function showGroup(photo: number, fallback: number) {
    const g = photo >= 0 ? groups.findIndex((x) => x.includes(photo)) : -1;
    document.getElementById(`group-card-${g >= 0 ? g : fallback}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function tryTimeGrouping(thumbFor: (idx: number) => Promise<Thumbnail>): Promise<boolean> {
    const byTime = await groupByTime(thumbFor);
    if (!byTime) return false;
    setGroups(withCovers(byTime.groups, photos));
    setGroupingNotices([
      `Grouped by when each photo was taken${byTime.aiChecks ? ` (${byTime.aiChecks} unclear pause${byTime.aiChecks === 1 ? "" : "s"} checked with AI)` : " (no AI needed)"}. Check the items below — merge or split if a pause fooled it.`,
    ]);
    setStep("review");
    return true;
  }

  async function makeThumb(idx: number, dim = THUMB_DIMENSION): Promise<Thumbnail> {
    // Made once when the photo was prepared: no full-size re-open per photo.
    const small = photos[idx]?.thumbBlob;
    if (small && dim <= THUMB_DIMENSION) {
      const data = await blobToBase64(small).catch(() => "");
      if (data) return { data, mediaType: "image/jpeg" };
    }
    const { dataUrl, mediaType } = await resizeFromDataUrl(photos[idx].previewUrl, dim, dim > THUMB_DIMENSION ? 0.7 : THUMB_QUALITY);
    return { data: dataUrl.split(",")[1], mediaType };
  }

  // Used for a stretch of a SKU batch that has no SKU photos at all (Dec 14:
  // Sel's leather jackets had none, and strict grouping made one 86-photo
  // item). Look-alike split of one stretch of photos (no SKU photos inside it).
  // Chunks run 4 at a time: each chunk also gets the photo just before it,
  // so the AI can tell whether its first photos continue that item.
  // Parts that already came back (kept across taps: a retry only re-sends
  // the parts that failed). Weak signal on Sel's phone (Dec 14) made one
  // part fail and threw the whole split away.
  const lookAnswers = useRef(new Map<string, LookAnswer>());
  async function lookGroupPhotos(indices: number[], onProgress?: (done: number, total: number) => void): Promise<LookResult> {
    const chunks = lookChunks(indices);
    let done = chunks.filter((c) => lookAnswers.current.has(lookChunkKey(c))).length;
    onProgress?.(done, chunks.length);
    // Photo uploads wait while the split sends its photos (one weak signal).
    const release = holdPhotoUploads();
    let failed = 0;
    try {
      await mapLimit(chunks, 2, async (chunk) => {
        const key = lookChunkKey(chunk);
        if (lookAnswers.current.has(key)) return;
        // Dec 22: a photo the phone can't open never holds the split up.
        const images = await mapLimit(chunk.photos, COMPRESS_CONCURRENCY, async (idx) =>
          (await boundedImage(() => makeThumb(idx), () => makeThumb(idx), { data: BLANK_JPEG_B64, mediaType: "image/jpeg" }, MARKER_THUMB_TIMEOUT_MS)).image);
        for (let attempt = 1; ; attempt++) {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 30_000);
          try {
            const data = await apiFetch<LookAnswer & { error?: string }>("/api/group-photos", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ images, mode: "look", context: chunk.context }),
              signal: ctl.signal,
            });
            if (!Array.isArray(data.starts)) throw new Error(data.error || "Grouping by look failed");
            lookAnswers.current.set(key, { starts: data.starts, unsure: data.unsure ?? [], kinds: data.kinds ?? [] });
            onProgress?.(++done, chunks.length);
            return;
          } catch (e) {
            if (attempt >= 4 || !retryableLookError(e)) { failed++; return; }
            await new Promise((r) => setTimeout(r, [1000, 3000, 8000][attempt - 1] + Math.random() * 500));
          } finally {
            clearTimeout(timer);
          }
        }
      });
    } finally {
      release();
    }
    if (failed > 0) {
      throw new Error(
        `The signal dropped: ${done} of ${chunks.length} parts are done and kept. Tap Split by look again and it sends only the ${chunks.length - done} missing.`
      );
    }
    return joinLookAnswers(chunks, chunks.map((c) => lookAnswers.current.get(lookChunkKey(c))!));
  }

  // One tap on a big item: split it by look (no SKU photos inside it).
  const [lookBusy, setLookBusy] = useState<number | null>(null);
  const [lookProgress, setLookProgress] = useState<{ done: number; total: number } | null>(null);
  // What happened, shown on that item's own card (the top of the page is far away).
  const [lookNote, setLookNote] = useState<{ photos: number[]; text: string; bad?: boolean } | null>(null);
  // Items with more photos than one item ever needs: the Analyze button
  // first shows them (one extra tap) instead of analyzing a 100-photo mix.
  const [hugeAck, setHugeAck] = useState(false);
  const hugeItems = groups.map((g, i) => (g.length > MAX_ANALYSIS_PHOTOS ? i : -1)).filter((i) => i >= 0);
  async function splitGroupByLook(gIdx: number) {
    const cur = groupsRef.current[gIdx] ?? groups[gIdx];
    if (!cur || cur.length < 2 || lookBusy !== null) return;
    setLookBusy(gIdx);
    setLookNote(null);
    setError(null);
    try {
      const look = await lookGroupPhotos(cur, (done, total) => setLookProgress({ done, total }));
      const parts = look.items;
      if (parts.length < 2) { setLookNote({ photos: cur, text: "The AI thinks these photos are all one item, so nothing changed. Use Move to, or the scissors on a photo, to split it by hand." }); return; }
      // Find the item again by its photos (it may have moved or been re-sorted meanwhile).
      const key = [...cur].sort((x, y) => x - y).join(",");
      const now = groupsRef.current;
      const at = now.findIndex((g) => [...g].sort((x, y) => x - y).join(",") === key);
      if (at < 0) { setLookNote({ photos: cur, text: "This item changed while it was being split, so nothing was changed. Tap Split by look again.", bad: true }); return; }
      const extra = parts.length - 1;
      pushUndo(`Item ${at + 1} split by look`);
      exitSelect();
      for (const p of cur) delete skuByPhoto.current[p];
      setCustomSkus((prev) => {
        const next: Record<number, string> = {};
        for (const [k, v] of Object.entries(prev)) { const n = Number(k); if (n !== at) next[n > at ? n + extra : n] = v; }
        return next;
      });
      const next = now.map((g) => [...g]);
      next.splice(at, 1, ...withCovers(parts, photos));
      groupsRef.current = next;
      setGroups(next);
      setSplitSuspects((prev) => prev.filter((sp) => sp.group !== at).map((sp) => (sp.group > at ? { ...sp, group: sp.group + extra } : sp)));
      countGroupFix();
      const why = { few: "very few photos", many: "a lot of photos", no_full: "no full view" } as const;
      const odd = look.odd.map((o) => `Item ${at + o.item + 1} (${why[o.why]})`);
      const doubt = look.unsure.length;
      setLookNote({
        photos: parts[0],
        text:
          `Split into ${parts.length} items (Items ${at + 1}–${at + parts.length}). Check them, then type each one's SKU.` +
          (odd.length ? ` Look closely at ${odd.join(", ")}.` : "") +
          (doubt ? ` The AI wasn't sure at ${doubt} spot${doubt === 1 ? "" : "s"}; use Move to if a photo is on the wrong jacket.` : ""),
        bad: odd.length > 0 || doubt > 0,
      });
    } catch (e) {
      setLookNote({ photos: cur, text: (e as Error).message || "Couldn't split that item by look. Try again.", bad: true });
    } finally {
      setLookBusy(null);
      setLookProgress(null);
    }
  }

  // auto: the speed-plan auto-start -- only the SKU-card split runs; with no
  // cards found it quietly goes back to the upload screen (Group as before).
  async function handleGroupPhotos(opts: { auto?: boolean } = {}): Promise<{ groups: number[][]; clean: boolean } | null> {
    setError(null);
    if (!opts.auto) { setPartialPick(null); setSortingStopped(false); }

    // Manual dividers are the most explicit signal available -- if the
    // seller tapped any, skip AI grouping entirely (free, instant, and
    // can't be mis-grouped) instead of the two AI-based paths below. Each
    // tapped photo is excluded from its item's listing photos, same as an
    // AI-detected marker -- see buildGroupsFromManualDividers.
    setGroupingNotices([]);
    // By photo, not by item: only a new sort of the photos starts it over (it
    // used to be wiped when the analysis started, so the SKU photo never showed).
    setSkuCardInfo({});
    setAutoPlacedPhotos(new Set());
    setSplitSuspects([]);
    setAutoFixes(null);
    if (anyManualMarks) {
      const finalGroups = buildGroupsFromDividers(manualDividers, newItemStarts, photos.length);
      setManualDividers(new Set());
      setNewItemStarts(new Set());
      setGroups(withCovers(finalGroups, photos));
      setStep("review");
      // The seller marked every item themselves: nothing to check.
      return { groups: finalGroups, clean: true };
    }

    setStep("grouping");
    setUndoStack([]);
    setTakenOff([]);
    exitSelect();
    const groupingStart = Date.now();
    // "Stop" on the grouping screen (Dec 14: Sel's 149-photo batch sat on
    // "Finding SKU cards" for 40+ minutes with no way out).
    groupingAbort.current?.abort();
    const stopCtl = new AbortController();
    groupingAbort.current = stopCtl;
    const stopped = () => stopCtl.signal.aborted;
    const STOPPED = "__grouping_stopped__";
    // The whole batch grouped by look, SKUs left blank (Split by look rules:
    // shade, print, collar, label; close-ups and tags go with their garment).
    // "none_found": the card search found no SKU photo (Dec 14, Sel's hoodies).
    // "no_cards": the seller said the batch has none (Dec 22). Never starts by itself.
    async function groupAllByLook(why: "none_found" | "no_cards"): Promise<{ groups: number[][]; clean: boolean } | null> {
      const total = photos.length;
      const lead = why === "no_cards" ? "No SKU photos in this batch" : "No SKU photos found";
      let look: LookResult;
      if (total < 2) {
        look = { items: total ? [[0]] : [], odd: [], unsure: [] };
      } else {
        setGroupingProgress(`${lead} — grouping by look…`);
        try {
          look = await lookGroupPhotos(photos.map((_, i) => i), (done, all) => setGroupingProgress(`${lead} — grouping by look: ${done} of ${all} parts…`));
        } catch (e) {
          if (stopped()) { setStep("upload"); return null; }
          setStep("upload");
          setError(((e as Error).message || "Couldn't group by look.").replace("Tap Split by look again", "Tap Make drafts again"));
          return null;
        }
      }
      if (stopped()) { setStep("upload"); return null; }
      const finalGroups = withCovers(look.items, photos);
      skuByPhoto.current = {};
      groupsRef.current = finalGroups;
      setGroups(finalGroups);
      setCustomSkus({});
      setAutoFixes(null);
      const oddWhy = { few: "very few photos", many: "a lot of photos", no_full: "no full view" } as const;
      const odd = look.odd.map((o) => `Item ${o.item + 1} (${oddWhy[o.why]})`);
      setGroupingNotices([
        why === "no_cards"
          ? `No SKU photos in this batch: these ${total} photos were grouped by look into ${finalGroups.length} items. Check each item, then type its SKU or tap Number these items.`
          : `No SKU photos were found, so these ${total} photos were grouped by look into ${finalGroups.length} items. Check each item, then type its SKU or tap Number these items.`,
        ...(odd.length ? [`Look closely at ${odd.join(", ")}.`] : []),
        ...(look.unsure.length ? [`The AI wasn't sure at ${look.unsure.length} spot${look.unsure.length === 1 ? "" : "s"}; use Move to if a photo is on the wrong item.`] : []),
      ]);
      sessionRef.current.groupFlags = (sessionRef.current.groupFlags ?? 0) + odd.length + look.unsure.length;
      setStep("review");
      return { groups: finalGroups, clean: false };
    }

    try {
      // Camera-roll times: group by the pauses between shots -- free for
      // clear pauses, AI only for the unclear ones (thumbnails made only
      // for those). Divider-shot detection, when on, goes first (below).
      if (!skuCardsOn && (await tryTimeGrouping(makeThumb))) return null;
      // No SKU photos in this batch (the seller said so): straight to grouping by look.
      if (skuCardsOn && !cardsForBatch) return await groupAllByLook("no_cards");

      // Small copies are made only when a step needs them (Dec 14: making
      // all 149 up front, each one a download of the server copy on a
      // reopened batch, sat on "AI is grouping" with no count). Photos with
      // server links go to the SKU search as links and need none.
      const thumbCache = new Map<number, Promise<Thumbnail>>();
      const thumbOf = (i: number): Promise<Thumbnail> => {
        let t = thumbCache.get(i);
        if (!t) {
          t = makeThumb(i);
          thumbCache.set(i, t);
          t.catch(() => thumbCache.delete(i));
        }
        return t;
      };

      const totalPhotos = photos.length;

      if (cardsForBatch) {
        setGroupingProgress(`Getting photos ready — 0 of ${totalPhotos}…`);
        // SKU cards (speed plan P1-1: ON by default; first or last photo). Each chunk is
        // an independent per-photo classification (unlike the
        // similarity-grouping chunks below, no group can straddle a
        // chunk boundary), so chunks are safe to run concurrently instead
        // of strictly one after another.
        // Dec 13: markers can be a SKU written in marker on a dark poly bag,
        // which can't be read on the 256 px thumbnail. Card search looks at a
        // sharper copy (falls back to the thumbnail if it can't be made).
        // Dec 14: each part's sharper copies are made when that part is sent
        // (was: all 149 first, with no progress shown), and a copy that never
        // finishes falls back to the small one after a few seconds.
        let prepared = 0;
        // Dec 22: every copy has a time limit (the old fallback could wait
        // forever on a photo the phone couldn't open). A photo with no copy
        // at all goes as a blank stand-in and is counted, never a hang.
        let unreadable = 0;
        const markerImage = async (i: number): Promise<Thumbnail> => {
          const r = await boundedImage(
            () => makeThumb(i, MARKER_SEARCH_DIM),
            () => thumbOf(i),
            { data: BLANK_JPEG_B64, mediaType: "image/jpeg" },
            MARKER_THUMB_TIMEOUT_MS,
          );
          if (r.failed) unreadable++;
          prepared++;
          return r.image;
        };
        const chunks: { start: number; count: number }[] = [];
        for (let start = 0; start < totalPhotos; start += GROUPING_CHUNK_SIZE) {
          chunks.push({ start, count: Math.min(GROUPING_CHUNK_SIZE, totalPhotos - start) });
        }

        // Dec 14: 3 parts at once (was 8). Eight ~1 MB uploads at once on a
        // weak phone signal is what left a part hanging; each part now gives
        // up after DIVIDER_CHUNK_TIMEOUT_MS and is tried again.
        const DIVIDER_DETECT_CONCURRENCY = 3;
        // Same photos already searched (e.g. auto-start found no cards, then
        // "Make drafts"): reuse that answer instead of asking the AI again.
        const searchKey = photos.map((p) => p.previewUrl.slice(-40)).join("|");
        // Only a full answer is reused: photos a dropped signal left unchecked are asked again.
        const cachedMarkers = markerSearch.current?.key === searchKey && markerSearch.current.unread.length === 0 ? markerSearch.current.markers : null;
        const chunkMarkers: { index: number; code: string }[][] = cachedMarkers ? [cachedMarkers] : new Array(chunks.length);
        // What each photo shows (kind, colours, print, fabric look): one garment per item (Dec 12 rules).
        const prints: Array<Fingerprint | null> = cachedMarkers ? [...markerSearch.current!.prints] : new Array(totalPhotos).fill(null);
        const unread: number[] = [];
        // Dec 17: a search the signal cut short keeps the parts it finished;
        // Make drafts again sends only the parts with unchecked photos.
        const partial = !cachedMarkers && markerSearch.current?.key === searchKey ? markerSearch.current : null;
        const partialUnread = new Set(partial?.unread ?? []);
        const chunkDone = chunks.map((ch) =>
          !!partial && !Array.from({ length: ch.count }, (_, k) => ch.start + k).some((i) => partialUnread.has(i)));
        let checked = 0;
        chunks.forEach((ch, c) => {
          if (!chunkDone[c] || !partial) return;
          chunkMarkers[c] = partial.markers.filter((m) => m.index >= ch.start && m.index < ch.start + ch.count);
          checked += ch.count;
        });
        let detectCursor = 0;
        let sending = 0;
        let retrying = 0;
        // Dec 30 (Sel's 94-photo batch, 0 checked after 6 minutes): three
        // 1 MB parts at once never fit through a weak signal, and each one
        // started over from nothing. Once a part fails, the rest go as small
        // pieces, one at a time, each counted as soon as it's back.
        let weak = earlyCards.current.failed;
        let deadPieces = 0;
        const pieceLimiter = createLimiter(1);
        // Requests stop on Stop and on Skip ("No SKU photos in this batch").
        const searchCtl = new AbortController();
        stopCtl.signal.addEventListener("abort", () => searchCtl.abort(), { once: true });
        let skipped = false;
        const SKIP = "__card_search_skipped__";
        let lastChecked = 0;
        let movedAt = Date.now();
        const showProgress = () => {
          if (stopped() || skipped) return;
          if (checked !== lastChecked) { lastChecked = checked; movedAt = Date.now(); }
          const slow = sending > 0 && Date.now() - movedAt > SLOW_SEARCH_MS;
          if (checked === 0 && sending === 0) setGroupingProgress(`Getting photos ready — ${Math.min(prepared, totalPhotos)} of ${totalPhotos}…`);
          else setGroupingProgress(cardSearchLine(checked, totalPhotos, retrying > 0 || slow));
        };
        // Photos already uploaded go as their links (the server reads them
        // from storage); only a part with an unsent photo sends pictures.
        const linkOf = (i: number): string | undefined => photos[i]?.url || uploadedPhotoUrls.current[i] || undefined;
        async function detectChunk(payload: { images: Thumbnail[] } | { urls: string[] }) {
          const data = await apiFetch<{ markers?: { index: number; code: string }[]; fingerprints?: Array<Fingerprint | null>; error?: string }>(
            "/api/detect-item-dividers",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...payload, fingerprint: false }),
              signal: searchCtl.signal,
              timeoutMs: DIVIDER_CHUNK_TIMEOUT_MS,
            }
          );
          if (!data?.markers) throw new Error(data?.error || "Divider detection failed");
          return data;
        }
        async function detectWorker() {
          while (detectCursor < chunks.length) {
            if (stopped()) throw new Error(STOPPED);
            if (skipped) throw new Error(SKIP);
            const c = detectCursor++;
            if (chunkDone[c]) continue;
            const chunk = chunks[c];
            // Already asked while the photos were getting ready?
            const early = earlyCards.current.parts.get(partKey(photos.slice(chunk.start, chunk.start + chunk.count)));
            if (early) {
              prepared += chunk.count;
              sending++;
              showProgress();
              const found = await Promise.race([
                early,
                new Promise<null>((res) => searchCtl.signal.addEventListener("abort", () => res(null), { once: true })),
              ]);
              if (stopped()) throw new Error(STOPPED);
              if (skipped) throw new Error(SKIP);
              if (found) {
                chunkMarkers[c] = found.map((m) => ({ index: m.index + chunk.start, code: m.code }));
                checked += chunk.count;
                showProgress();
                continue;
              }
              prepared -= chunk.count;
              if (earlyCards.current.failed) weak = true;
            }
            // Dec 17 (Sel's 159-photo batch): a part never waits for the full
            // ~1 MB uploads. Photos already uploaded go as links; otherwise the
            // phone sends its small 512 px copies (~50 KB, what the AI reads at
            // low detail anyway) right away, and the uploads carry on later.
            const links = Array.from({ length: chunk.count }, (_, k) => linkOf(chunk.start + k));
            const payload = links.every((u): u is string => !!u && u.startsWith("/api/photos/"))
              ? (prepared += chunk.count, { urls: links as string[] })
              : { images: await mapLimit(Array.from({ length: chunk.count }, (_, k) => chunk.start + k), COMPRESS_CONCURRENCY, markerImage) };
            showProgress();
            if (stopped()) throw new Error(STOPPED);
            if (skipped) throw new Error(SKIP);
            sending++;
            showProgress();
            // One request; null when it didn't get through (worth another try).
            const ask = async (p: typeof payload) => {
              try {
                return await detectChunk(p);
              } catch (e) {
                if (stopped()) throw new Error(STOPPED);
                if (skipped) throw new Error(SKIP);
                const why = (e as { data?: { error?: string } }).data?.error ?? (e as Error).message;
                // No credit, signed out, or the AI usage limit: retrying can't help, say so.
                if (looksOutOfCredit(why) || (e as { status?: number }).status === 401 || /usage limit|safety limit/i.test(why)) throw new Error(why);
                return null;
              }
            };
            chunkMarkers[c] = [];
            const take = (data: Awaited<ReturnType<typeof detectChunk>>, piece: { start: number; count: number }) => {
              const at = chunk.start + piece.start;
              chunkMarkers[c].push(...(data.markers ?? []).map((m) => ({ index: m.index + at, code: m.code })));
              (data.fingerprints ?? []).forEach((f, k) => { if (f && at + k < totalPhotos) prints[at + k] = f; });
              deadPieces = 0;
              checked += piece.count;
              showProgress();
            };
            const whole = weak ? null : await ask(payload);
            if (whole) {
              take(whole, { start: 0, count: chunk.count });
            } else {
              weak = true;
              retrying++;
              showProgress();
              try {
                for (const piece of smallPieces(chunk.count)) {
                  await pieceLimiter.run(async () => {
                    const cut = <T,>(list: T[]) => list.slice(piece.start, piece.start + piece.count);
                    const small = links.every((u) => u?.startsWith("/api/photos/")) ? { urls: cut(links as string[]) } : { images: cut((payload as { images: Thumbnail[] }).images) };
                    for (let attempt = 0; attempt < 2; attempt++) {
                      if (stopped()) throw new Error(STOPPED);
                      if (skipped) throw new Error(SKIP);
                      if (deadPieces >= DEAD_SIGNAL_PIECES) break; // nothing gets through: stop and say so
                      if (attempt) await new Promise((r) => setTimeout(r, 2000));
                      const sentAt = Date.now();
                      const data = await ask(small);
                      if (data) {
                        take(data, piece);
                        weak = Date.now() - sentAt > QUICK_PIECE_MS; // signal's back: later parts go whole again
                        return;
                      }
                    }
                    // Still unread: named to the seller, never guessed.
                    deadPieces++;
                    for (let k = 0; k < piece.count; k++) unread.push(chunk.start + piece.start + k);
                  });
                }
              } finally {
                retrying--;
              }
            }
            showProgress();
          }
        }
        if (!cachedMarkers) {
          showProgress();
          // The full photo uploads pause while the search sends its small
          // copies (uploads already going finish; auto-resumes after a while).
          const releaseUploads = holdPhotoUploads(CARD_SEARCH_HOLD_MS);
          skipCardSearch.current = () => { skipped = true; searchCtl.abort(); dropEarlyCards(); };
          setCardSearchOn(true);
          const slowTimer = setInterval(showProgress, 5000); // says "weak signal" when nothing has moved
          try {
            await Promise.all(
              Array.from({ length: Math.min(DIVIDER_DETECT_CONCURRENCY, chunks.length) }, () => detectWorker())
            );
          } catch (e) {
            if ((e as Error).message !== SKIP) throw e;
          } finally {
            clearInterval(slowTimer);
            releaseUploads();
            skipCardSearch.current = null;
            setCardSearchOn(false);
          }
          if (stopped()) throw new Error(STOPPED);
          // App health line: how long the search took and what it couldn't check.
          reportClientError(
            skipped ? "grouping.cards_skipped" : unread.length ? "grouping.cards_unread" : "grouping.cards_done",
            new Error(`SKU card search: ${totalPhotos} photos, ${skipped ? "skipped by the seller" : `${unread.length} not checked`}, ${unreadable} unreadable, ${Math.round((Date.now() - groupingStart) / 1000)} s`),
            { photos: totalPhotos, unread: unread.length, unreadable, skipped },
            "warning",
          );
          // Skipped ("No SKU photos in this batch"): group by look, no SKUs.
          if (skipped) {
            setNoCardsBatch(true);
            return await groupAllByLook("no_cards");
          }
          if (unread.length === totalPhotos) throw new Error("Couldn't check the photos for SKU photos (weak signal). No SKU photos in this batch? Tick \"No SKU photos in this batch\" and tap Make drafts. Otherwise check your signal and tap Make drafts again, or tap Finish without me.");
        }

        const markers = chunkMarkers.flat();
        markerSearch.current = { key: searchKey, markers, prints, unread };

        // Some photos couldn't be checked (weak signal): don't guess, say so.
        // Dec 17: this ran only when NO card was found, so a part-read batch
        // went on and split the unchecked stretch "by look" as if it had no
        // SKU photos (Sel's 159-photo batch, 90 unchecked).
        if (unread.length > 0) {
          setStep("upload");
          setError(`The signal dropped while looking for SKU photos (${unread.length} of ${totalPhotos} photos not checked). Tap Make drafts again to check just those, or tick "No SKU photos in this batch" if it has none.`);
          return null;
        }

        if (markers.length > 0) {
          // Cards open or close their items? Settings, then the batch itself
          // (a card at the very start/end, shot timing), then Sel's habit.
          const decision = inferCardPosition(markers as Marker[], totalPhotos, {
            mode: speed.skuCardMode,
            times: groupingTimes(photos) ?? undefined,
            stats: speed.skuCardStats,
          })!;
          const split = buildSkuGroups(markers as Marker[], totalPhotos, decision.position);
          cardPosRef.current = decision.position;
          // Card numbers as one run: doubtful cards re-read sharp, then misreads fixed (advisor plan, Dec 12).
          if (opts.auto) setGroupingProgress("Checking SKU numbers…");
          const seq = await settleSkuRun(split.groups, split.skuByGroupIndex, decision.position);
          if (stopped()) throw new Error(STOPPED);
          seq.codes.forEach((c, k) => { if (c) split.skuByGroupIndex[k] = c; else delete split.skuByGroupIndex[k]; });
          // Strict markers (Dec 13, Sel's rule): items are cut at SKU markers
          // and nothing else -- no splitting on pauses, no moving photos by
          // looks. Doubts (skipped number, huge item) get one sharp look at
          // that item only; anything still unclear is shown, never guessed.
          let gs = split.groups.map((g) => [...g]);
          let codes: Array<string | undefined> = [...seq.codes];
          const position = decision.position;
          const secondLookFixes: string[] = [];
          const doubts = strictSuspects(gs, codes, position).slice(0, 6);
          if (doubts.length) {
            if (opts.auto) setGroupingProgress("Taking a closer look at a missing SKU photo…");
            // Highest group first, so earlier group numbers stay valid after a split.
            for (const d of [...doubts].sort((x, y) => y.group - x.group)) {
              const g = gs[d.group];
              if (!g || g.length < 3) continue;
              const look = g.slice(0, 24);
              try {
                const imgs = await mapLimit(look, 4, (idx) => makeThumb(idx, 768).catch(() => thumbOf(idx)));
                const data = await withTimeout(
                  apiFetch<{ markers?: { index: number; code: string }[] }>("/api/detect-item-dividers", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ images: imgs, fingerprint: false, detail: "high" }),
                  }),
                  60_000,
                  () => ({ markers: [] }),
                );
                const found = (data.markers ?? []).map((m) => ({ index: look[m.index], code: m.code })).filter((m) => m.index !== undefined);
                const expected = d.kind === "skipped_number" ? missingCode(codes, d.group, position) : null;
                const r = splitAtFoundMarker(gs, codes, d.group, found, { position, expected });
                if (r) {
                  gs = r.groups;
                  codes = r.codes;
                  secondLookFixes.push(r.code);
                  const markerIdx = found.find((m) => m.code.trim() === r.code)?.index;
                  if (markerIdx !== undefined && markerSearch.current) markerSearch.current.markers.push({ index: markerIdx, code: r.code });
                }
              } catch { /* keep the flag */ }
            }
          }
          // A huge item the closer look found no SKU photo in = a stretch
          // shot without SKU photos (Dec 14: Sel's leather jackets, 86
          // photos as one item). Split that stretch by look, leave its SKUs
          // blank and show it; nothing starts by itself.
          const lookSplit: string[] = [];
          const hugeLeft = strictSuspects(gs, codes, position).filter((sp) => sp.kind === "huge").map((sp) => sp.group).sort((a, b) => b - a);
          for (const gi of hugeLeft) {
            const g = gs[gi];
            if (!g || g.length < LOOK_SPLIT_MIN) continue;
            if (opts.auto) setGroupingProgress("Some photos have no SKU photo: grouping those by look…");
            try {
              const parts = (await lookGroupPhotos(g)).items;
              if (parts.length < 2) continue;
              gs = [...gs.slice(0, gi), ...parts, ...gs.slice(gi + 1)];
              codes = [...codes.slice(0, gi), ...parts.map(() => undefined), ...codes.slice(gi + 1)];
              lookSplit.push(`${g.length} photos → ${parts.length} items`);
            } catch { /* keep it flagged */ }
          }
          const suspects = strictSuspects(gs, codes, position).map((sp, k) => ({ ...sp, id: k, text: suspectText(sp, codes) }));
          const applyGrouping = (groupsIn: number[][], codesIn: Array<string | undefined>) => {
            const finalGroups = withCovers(groupsIn, photos);
            skuByPhoto.current = {};
            groupsIn.forEach((g, k) => { const code = codesIn[k]; if (code) for (const idx of g) skuByPhoto.current[idx] = code; });
            groupsRef.current = finalGroups;
            setGroups(finalGroups);
            setCustomSkus((prev) => {
              const next = { ...prev };
              groupsIn.forEach((_, k) => { if (codesIn[k]) next[k] = codesIn[k]!; else delete next[k]; });
              for (const key of Object.keys(next)) if (Number(key) >= groupsIn.length) delete next[Number(key)];
              return next;
            });
            return finalGroups;
          };
          const finalMarkerGroups = applyGrouping(gs, codes);
          setAutoFixes(null);
          const lastMarker = Math.max(...markers.map((m) => m.index));
          const tail = openTail(gs, codes, position, lastMarker);
          setGroupingNotices([
            skuSplitNotice(split, decision),
            ...(secondLookFixes.length ? [`A closer look found ${secondLookFixes.length} SKU photo${secondLookFixes.length === 1 ? "" : "s"} the first pass missed (${secondLookFixes.join(", ")}) and split there.`] : []),
            ...(seq.fixed.length ? [`Fixed ${seq.fixed.length} SKU number${seq.fixed.length === 1 ? "" : "s"} that looked misread: ${seq.fixed.map((f) => `${f.from || "?"} → ${f.to}`).join(", ")}.`] : []),
            ...(seq.doubtful.length ? [`${seq.doubtful.length} SKU number${seq.doubtful.length === 1 ? "" : "s"} didn't fit the run: check ${seq.doubtful.map((k) => seq.codes[k] || "?").join(", ")}.`] : []),
            ...(lookSplit.length ? [`Some photos had no SKU photo between items (${lookSplit.join("; ")}), so those were split by look. Check them and type their SKUs.`] : []),
            ...(tail ? [`The last item (${tail} photo${tail === 1 ? "" : "s"}) has no SKU photo after it yet: add its SKU photo, or type its SKU.`] : []),
          ]);
          showSuspects(suspects);
          sessionRef.current.groupFlags = (sessionRef.current.groupFlags ?? 0) + suspects.length;
          sessionRef.current.groupAutoFixes = (sessionRef.current.groupAutoFixes ?? 0) + secondLookFixes.length;
          if (decision.reason === "structure" || decision.reason === "timing") {
            void fetch("/api/settings/speed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cardPosition: decision.position }) }).catch(() => {});
          }
          setStep("review");
          // Starts by itself only when every item has its own unique SKU, nothing is flagged,
          // and nothing was split by the second look (that gets your look first).
          const clean = codes.length === gs.length && codes.every(Boolean) && new Set(codes).size === codes.length
            && suspects.length === 0 && secondLookFixes.length === 0 && tail === 0 && lookSplit.length === 0;
          return { groups: finalMarkerGroups, clean };
        }
        // No SKU photo in the whole batch (Dec 14, Sel's hoodies): group by
        // look instead of stopping (see groupAllByLook).
        if (totalPhotos >= 2) return await groupAllByLook("none_found");
        setStep("upload");
        if (!opts.auto || totalPhotos >= 4) setError(NO_MARKERS_MESSAGE);
        return null;
        // Setting is on but this batch had no marker photos -- fall
        // through to AI-similarity grouping below instead of leaving the
        // seller with nothing.
      }

      // (Divider shots on but none found:) group by the pauses between shots.
      if (cardsForBatch && (await tryTimeGrouping((idx) => thumbOf(idx)))) return null;

      const finalGroups: number[][] = [];
      let pending: number[] = [];
      let cursor = 0;
      // Photos the server had to auto-place (AI skipped them) and any
      // "AI couldn't group this part" chunks -- shown as a non-blocking
      // notice on the review step instead of failing the whole batch.
      const autoPlacedGlobal: number[] = [];
      const duplicateGlobal: number[] = [];
      let anyUnusable = false;
      // Large batches take several sequential AI calls (see the chunking
      // below) with a deliberate pause between each to stay under OpenAI's
      // rate limit — that's real wait time, not wasted time, but it reads
      // as "stuck" without a number moving. Report actual photos organized
      // so far instead of an opaque "part N" so progress is always visible.
      const showProgress = totalPhotos > GROUPING_CHUNK_SIZE;

      while (cursor < totalPhotos) {
        if (showProgress) {
          setGroupingProgress(`Grouping photos — ${cursor} of ${totalPhotos} organized...`);
        }

        const take = Math.max(GROUPING_CHUNK_SIZE - pending.length, 1);
        const newIndices: number[] = [];
        for (let i = cursor; i < Math.min(cursor + take, totalPhotos); i++) {
          newIndices.push(i);
        }

        const chunkGlobalIndices = [...pending, ...newIndices];
        const chunkImages = await mapLimit(chunkGlobalIndices, COMPRESS_CONCURRENCY, (gi) => thumbOf(gi));

        const data = await apiFetch<{ groups?: number[][]; error?: string; repairs?: { autoPlaced: { photo: number; group: number }[]; duplicatesRemoved: number[]; unusable: boolean } }>("/api/group-photos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ images: chunkImages }),
        });

        if (!data.groups) {
          throw new Error(data.error || "Grouping failed");
        }

        const remapped: number[][] = data.groups.map((g: number[]) =>
          g.map((localIdx: number) => chunkGlobalIndices[localIdx])
        );
        if (data.repairs) {
          autoPlacedGlobal.push(...data.repairs.autoPlaced.map((a) => chunkGlobalIndices[a.photo]));
          duplicateGlobal.push(...data.repairs.duplicatesRemoved.map((d) => chunkGlobalIndices[d]));
          if (data.repairs.unusable) anyUnusable = true;
        }

        cursor += newIndices.length;
        const isLastChunk = cursor >= totalPhotos;

        if (isLastChunk) {
          finalGroups.push(...remapped);
          pending = [];
        } else {
          finalGroups.push(...remapped.slice(0, -1));
          pending = remapped[remapped.length - 1] ?? [];
        }

        if (showProgress) {
          setGroupingProgress(`Grouping photos — ${Math.min(cursor, totalPhotos)} of ${totalPhotos} organized...`);
        }

        if (!isLastChunk) {
          await delay(DELAY_BETWEEN_CHUNKS_MS);
        }
      }

      setGroups(withCovers(finalGroups, photos));
      setGroupingNotices(groupingNoticeLines(finalGroups, autoPlacedGlobal, duplicateGlobal, anyUnusable));
      setAutoPlacedPhotos(new Set(autoPlacedGlobal));
      setStep("review");
      return null;
    } catch (err) {
      const msg = (err as Error).message;
      // Stopped by the seller: back to the photos, nothing to report.
      if (msg === STOPPED || stopped()) { setStep("upload"); return null; }
      // Auto-start used to stay quiet on a failure; now a failed SKU search
      // says what happened (Dec 14: the seller was left guessing).
      setError(msg);
      setStep("upload");
      return null;
    } finally {
      if (groupingAbort.current === stopCtl) groupingAbort.current = null;
      setGroupingProgress("");
      recordSpan(timingsRef.current, "grouping", groupingStart, Date.now(), photos.length);
      bumpTimings();
    }
  }

  function movePhoto(photoIndex: number, fromGroup: number, toGroup: number) {
    if (fromGroup === toGroup) return;

    setGroups((prev) => {
      const next = prev.map((g) => [...g]);
      next[fromGroup] = next[fromGroup].filter((i) => i !== photoIndex);
      next[toGroup] = [...next[toGroup], photoIndex];
      return next.filter((g) => g.length > 0);
    });
  }

  function addNewGroup() {
    setGroups((prev) => [...prev, []]);
  }

  // Photo Select on a review card (one item at a time).
  const [cardSelect, setCardSelect] = useState<{ item: number; picks: number[] } | null>(null);
  function cardPhotoAction(i: number, kind: "main" | "earlier" | "later" | "crop" | "delete") {
    const group = groupsRef.current[i];
    const picks = cardSelect?.item === i ? cardSelect.picks : [];
    if (!group || !picks.length) return;
    if (kind === "crop") { void openCrop(picks[0]); return; }
    let next: number[] | null = group;
    if (kind === "main") { next = makeMainPhoto(group, picks[0]); coverChosen.current.add(i); }
    else if (kind === "earlier" || kind === "later") next = moveInside(group, picks, kind);
    else {
      next = removePicked(group, picks);
      if (!next) return;
      pushUndo(picks.length === 1 ? "Photo deleted" : `${picks.length} photos deleted`);
      setCardSelect({ item: i, picks: [] });
    }
    if (!next || next === group) return;
    const all = groupsRef.current.map((g, gi) => (gi === i ? next! : g));
    groupsRef.current = all;
    setGroups(all);
    markEdited(i);
  }

  function pushUndo(label: string) {
    const entry: UndoEntry = { groups: groupsRef.current.map((g) => [...g]), customSkus: { ...customSkus }, skuByPhoto: { ...skuByPhoto.current }, takenOff: [...takenOff], label };
    setUndoStack((prev) => [...prev.slice(-29), entry]);
    setUndoToastAt(Date.now());
  }

  function exitSelect() {
    setSelectMore(false);
    setSelectItem(null);
    setPicked([]);
    pickAnchor.current = null;
  }

  // The review as a ReviewLayout (src/lib/review-select.ts): each item's SKU is
  // what it would list with (typed SKU, else the SKU photo's code).
  function reviewLayout(): ReviewLayout {
    return {
      groups,
      skus: groups.map((g, i) => customSkus[i] || g.map((p) => skuByPhoto.current[p]).find(Boolean) || undefined),
      takenOff,
    };
  }

  function applyLayout(before: ReviewLayout, next: ReviewLayout, label: string, keepSelect = false) {
    if (!keepSelect) exitSelect();
    if (next === before) return;
    pushUndo(label);
    const maps = skuMaps(next);
    skuByPhoto.current = maps.skuByPhoto;
    setCustomSkus(maps.customSkus);
    groupsRef.current = next.groups;
    setGroups(next.groups);
    setTakenOff(next.takenOff);
    countGroupFix();
    const touched = new Set(keepSelect ? [] : picked);
    if (touched.size) setAutoPlacedPhotos((prev) => new Set([...prev].filter((p) => !touched.has(p))));
  }

  function selectAction(kind: "new" | "split" | "earlier" | "later" | "join" | "prev" | "next" | "cover" | "off" | number) {
    const g = selectItem;
    if (g === null || (!picked.length && kind !== "join")) return;
    const pos = cardPosRef.current;
    const cur = reviewLayout();
    const n = picked.length;
    const ph = n === 1 ? "1 photo" : `${n} photos`;
    if (kind === "earlier" || kind === "later") { applyLayout(cur, moveWithin(cur, g, picked, kind), `${ph} moved ${kind}`, true); return; }
    if (kind === "join") { exitSelect(); mergeGroupUp(g + 1); return; }
    if (kind === "split") applyLayout(cur, splitBefore(cur, g, picked[0], pos), `Item ${g + 1} split in two`);
    else if (kind === "new") applyLayout(cur, newItemFrom(cur, g, picked, pos), `${ph} made into a new item`);
    else if (kind === "prev") applyLayout(cur, moveTo(cur, g, picked, g - 1), `${ph} moved to Item ${g}`);
    else if (kind === "next") applyLayout(cur, moveTo(cur, g, picked, g + 1), `${ph} moved to Item ${g + 2}`);
    else if (kind === "cover") applyLayout(cur, makeCover(cur, g, picked[0]), `New main photo on Item ${g + 1}`);
    else if (kind === "off") applyLayout(cur, takeOff(cur, g, picked), `${ph} taken off`);
    else applyLayout(cur, moveTo(cur, g, picked, kind), `${ph} moved to Item ${kind + 1}`);
  }

  function putPhotoBack(photoIdx: number | "all") {
    let cur = reviewLayout();
    const before = cur;
    for (const p of photoIdx === "all" ? takenOff : [photoIdx]) cur = putBack(cur, p);
    applyLayout(before, cur, photoIdx === "all" ? "Photos put back" : "Photo put back");
  }

  function tapPick(gIdx: number, photoIdx: number, range: boolean) {
    const group = groups[gIdx] ?? [];
    if (range && pickAnchor.current !== null && group.includes(pickAnchor.current)) {
      const span = pickRange(group, pickAnchor.current, photoIdx);
      setPicked((prev) => [...prev, ...span.filter((p) => !prev.includes(p))]);
      return;
    }
    pickAnchor.current = photoIdx;
    setPicked((prev) => (prev.includes(photoIdx) ? prev.filter((p) => p !== photoIdx) : [...prev, photoIdx]));
  }



  function removeGroup(gIdx: number) {
    pushUndo(`Item ${gIdx + 1} removed`);
    exitSelect();
    setCustomSkus((prev) => {
      const next: Record<number, string> = {};
      for (const [k, v] of Object.entries(prev)) { const n = Number(k); if (n !== gIdx) next[n > gIdx ? n - 1 : n] = v; }
      return next;
    });
    setGroups((prev) => prev.filter((_, i) => i !== gIdx));
  }

  // Restores the groups layout exactly as it was right before the last
  // delete (see removePhoto/removeGroup above) — a full snapshot rather
  // than trying to re-insert one photo at one index, since deleting the
  // last photo in a group also drops that whole group and shifts every
  // index after it.
  function handleUndoRemove() {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    exitSelect();
    setUndoStack((prev) => prev.slice(0, -1));
    setUndoToastAt(0);
    skuByPhoto.current = last.skuByPhoto;
    setCustomSkus(last.customSkus);
    const before = groupsRef.current;
    groupsRef.current = last.groups;
    setGroups(last.groups);
    setTakenOff(last.takenOff);
    setCardSelect(null);
    if (step === "results") last.groups.forEach((g, gi) => { if (g.join() !== (before[gi] ?? []).join()) markEdited(gi); });
  }

  // Fixes the AI's most common mistake in one tap instead of moving every
  // photo across the boundary individually: when a single item's photos
  // got split into two adjacent groups, this folds gIdx's photos into the
  // group right before it and drops the now-empty group.
  function mergeGroupUp(gIdx: number) {
    if (gIdx <= 0) return;
    pushUndo(`Items ${gIdx} and ${gIdx + 1} joined`);
    exitSelect();
    setCustomSkus((prev) => {
      const next: Record<number, string> = {};
      for (const [k, v] of Object.entries(prev)) { const n = Number(k); if (n !== gIdx && n !== gIdx - 1) next[n > gIdx ? n - 1 : n] = v; }
      const code = cardPosRef.current === "first" ? prev[gIdx - 1] ?? prev[gIdx] : prev[gIdx] ?? prev[gIdx - 1];
      if (code) next[gIdx - 1] = code;
      return next;
    });
    if (step === "review") countGroupFix();
    const merged = [...(groups[gIdx - 1] ?? []), ...(groups[gIdx] ?? [])];
    if (merged.length > MAX_ANALYSIS_PHOTOS) {
      setLookNote({
        photos: merged,
        text: `These two items are now one item with ${merged.length} photos. If that was a mistake, tap Undo.`,
        bad: true,
      });
    }
    setGroups((prev) => {
      const next = prev.map((g) => [...g]);
      next[gIdx - 1] = [...next[gIdx - 1], ...next[gIdx]];
      next.splice(gIdx, 1);
      return next;
    });
  }

  // The opposite mistake: the AI merged two different items into one
  // group. Splits everything from this photo onward into a brand new
  // group inserted right after the current one, instead of requiring
  // each photo to be moved out individually.
  function splitGroupAt(gIdx: number, photoIndex: number) {
    const cur = groups[gIdx] ?? [];
    const at = cur.indexOf(photoIndex);
    if (at > 0) {
      // The half the card was on keeps the SKU; the other half gets a new one.
      const loses = cardPosRef.current === "first" ? cur.slice(at) : cur.slice(0, at);
      for (const p of loses) delete skuByPhoto.current[p];
      setCustomSkus((prev) => {
        const next: Record<number, string> = {};
        for (const [k, v] of Object.entries(prev)) { const n = Number(k); next[n > gIdx ? n + 1 : n] = v; }
        const code = prev[gIdx];
        delete next[gIdx];
        if (code) next[cardPosRef.current === "first" ? gIdx : gIdx + 1] = code;
        return next;
      });
      if (step === "review") countGroupFix();
    }
    setGroups((prev) => {
      const next = prev.map((g) => [...g]);
      const group = next[gIdx];
      const pos = group.indexOf(photoIndex);
      if (pos <= 0) return prev; // already the start of this item — nothing to split off
      const tail = group.slice(pos);
      next[gIdx] = group.slice(0, pos);
      next.splice(gIdx + 1, 0, tail);
      return next;
    });
  }

  // Every photo of the item (up to MAX_ANALYSIS_PHOTOS), in order. Uploaded
  // photos go by URL (keeps the request small). A photo whose upload gave up
  // is uploaded again first (Dec 30: Sel's polo had four of those and every
  // Retry sent them full size, over the server's size limit). What still has
  // no URL goes inline, up to MAX_PHOTOS_PER_ITEM and never over `budget`.
  async function groupImagesForRequest(group: number[], photoList: SlotImage[] = photos, budget = INLINE_BUDGET) {
    const idxs = group.slice(0, MAX_ANALYSIS_PHOTOS);
    const gaveUp = new Set(photosNeedingUpload(photoList, uploadedPhotoUrls.current, uploadPromises.current));
    startBackgroundUploads(idxs.filter((idx) => gaveUp.has(idx)).map((idx) => ({ idx, photo: photoList[idx] })));
    const urls = await Promise.all(idxs.map((idx) => waitForPhotoUrl(idx)));
    const readInline = async () => {
      const full: (string | null)[] = idxs.map(() => null);
      let inline = 0;
      for (let k = 0; k < idxs.length; k++) {
        if (urls[k] || inline >= MAX_PHOTOS_PER_ITEM || !photoList[idxs[k]]) continue;
        // A dead photo blob (iPhone, after a reload) can hang the read: skip it after 8 s.
        full[k] = await withTimeout(photoBase64(photoList[idxs[k]]), 8000, () => null);
        if (full[k]) inline++;
      }
      return full;
    };
    let full = await readInline();
    // More photos still uploading than can go inline (by count or by size)?
    // Give the uploads extra time: the AI reads tags best at full size.
    if (urls.filter((u) => !u).length > MAX_PHOTOS_PER_ITEM || !fitsInline(full, INLINE_BUDGET)) {
      const late = await Promise.all(idxs.map((idx, k) => (urls[k] ? Promise.resolve(urls[k]) : waitForPhotoUrl(idx, UPLOAD_WAIT_MS * 2))));
      late.forEach((u, k) => { if (u) urls[k] = u; });
      full = await readInline();
    }
    const fitted = await fitInline(full, async (k, maxDim) => {
      const blob = photoList[idxs[k]]?.blob;
      if (!blob) return null;
      return withTimeout(processPhoto(blob, { fix: false, maxDim }).then((px) => blobToBase64(px.blob)).catch(() => null), 8000, () => null);
    }, budget);
    const out: { url?: string; data?: string; mediaType?: string }[] = [];
    const sent: number[] = [];
    idxs.forEach((idx, k) => {
      const url = urls[k];
      const data = fitted[k];
      if (url) out.push({ url });
      else if (data) out.push({ data, mediaType: photoList[idx].mediaType });
      else return;
      sent.push(idx);
    });
    return Object.assign(out, { sent });
  }

  // One analyze-batch call for one item, retried after a pause when
  // OpenAI rate-limited it (the server already backed off once inside).
  async function analyzeItem(group: number[], photoList?: SlotImage[]): Promise<{ results?: AiResult[]; error?: string }> {
    let images = await groupImagesForRequest(group, photoList);
    let madeSmaller = false;
    // Speed review (Dec 18): the price lookup runs on the server alongside the
    // category fill, so the card (and its first save) already has the price.
    // Same front photo the separate lookup uses.
    const first = group[0];
    const priceHint = !photoList && first !== undefined && photos[first] ? await priceSearchPhoto(first) : undefined;
    let netTries = 0;
    for (let attempt = 1; ; attempt++) {
      const start = Date.now();
      let data: { results?: AiResult[]; error?: string };
      // Never wait forever: a reply lost on weak signal used to leave the
      // card on "Retrying…" for good. Abort, then try again by itself.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ANALYZE_TIMEOUT_MS);
      try {
        // A reply cut off (app sent to the background mid-answer) parses as null.
        data = (await apiFetch<{ results?: AiResult[]; error?: string } | null>("/api/analyze-batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ groups: [{ images, ...(priceHint ? { price: priceHint } : {}) }] }),
          signal: ctrl.signal,
        })) ?? { error: "No answer from the server. Tap Retry." };
      } catch (error) {
        if ((isNetworkFailure(error) || ctrl.signal.aborted) && netTries < ANALYZE_NETWORK_RETRIES) {
          netTries++;
          clearTimeout(timer);
          recordSpan(timingsRef.current, "analysis", start, Date.now());
          await delay(2000 * netTries);
          continue;
        }
        // Over the server's size limit after all: once more with small copies, never an error to tap at.
        if ((error as { status?: number })?.status === 413 && !madeSmaller) {
          madeSmaller = true;
          clearTimeout(timer);
          reportClientError("analysis.too_large", new Error(`${images.filter((im) => im.data).length} photos sent inline were over the size limit; sent again smaller`), { inline: images.filter((im) => im.data).length, photos: images.length }, "warning");
          images = await groupImagesForRequest(group, photoList, INLINE_BUDGET_SMALL);
          continue;
        }
        data = { error: ctrl.signal.aborted ? "The answer took too long (weak signal?). Tap Redo with AI." : error instanceof Error ? error.message : "Analysis failed" };
      } finally {
        clearTimeout(timer);
      }
      recordSpan(timingsRef.current, "analysis", start, Date.now());
      const r = data.results?.[0];
      if (r?.rateLimited && attempt <= ANALYSIS_RATE_LIMIT_RETRIES) {
        timingsRef.current.retries++;
        await delay(retryDelayMs(attempt, { isRateLimit: true }));
        continue;
      }
      if (r && !r.error) {
        recordItemServer(timingsRef.current, r.timings);
        // AI cover pick (biggest graphic side first) -> the photo's id in this batch.
        const k = aiCoverIndex(r.coverPhoto, images.length, r.tapePhotos);
        if (k > 0 && images.sent[k] !== undefined) r.coverPhotoId = images.sent[k];
        const tag = tagPhotoNumbers(r.tagPhotos, images.length)[0];
        if (tag !== undefined && images.sent[tag] !== undefined) r.tagPhotoId = images.sent[tag];
        // The garment box is on that same photo (photo 0 when the AI kept the order).
        // Only when the AI's pick was taken as-is (a refused pick = box on another photo).
        const asked = Number(r.coverPhoto ?? 0);
        if ((asked === k || (k === 0 && !(asked > 0))) && images.sent[k] !== undefined && parseCoverBox(r.coverBox)) r.coverBoxPhotoId = images.sent[k];
      }
      bumpTimings();
      return data;
    }
  }

  // Free, synchronous, no network call -- see matchStoreCategoryByKeyword.
  // Only fills items that don't already have a choice (undefined), so it
  // never clobbers a manual pick or an AI suggestion that landed first.
  function keywordSuggestAll(allResults: AiResult[]) {
    if (storeCategories.length === 0) return;
    setStoreCategoryChoice((prev) => {
      const next = { ...prev };
      allResults.forEach((r, i) => {
        if (r.error || r.pending) return;
        const item = { title: r.suggestedTitle, itemType: r.itemType };
        // Keep an existing pick unless it clearly belongs to another kind
        // of item (a polo on the "Outerwear & Coats" shelf).
        if (next[i] !== undefined && !storeCategoryConflict(item, next[i])) return;
        next[i] = matchStoreCategoryByKeyword(
          { title: r.suggestedTitle, itemType: r.itemType, brand: r.brand },
          storeCategories
        );
      });
      return next;
    });
  }

  // One AI store-category call for a single item. Throws on failure
  // (including an AI-cap 429, whose message equals AI_CAP_MESSAGE) so
  // callers can decide how to handle that -- a bulk pass wants to notice a
  // cap hit once for the whole batch, a single retry can just swallow it.
  async function requestStoreCategoryAi(result: AiResult): Promise<StoreCategoryLite | null> {
    const data = await apiFetch<{ categoryId: string | null; categoryPath: string | null }>(
      "/api/ebay/store-categories/suggest",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: result.suggestedTitle,
          itemType: result.itemType,
          brand: result.brand,
          color: result.color,
          description: result.description,
        }),
      }
    );
    if (!data.categoryId) return null;
    return (
      storeCategoriesRef.current.find((c) => c.id === data.categoryId) ??
      (data.categoryPath ? { id: data.categoryId, name: data.categoryPath, path: data.categoryPath } : null)
    );
  }

  // Bulk AI pass across a freshly-analyzed batch, gated by Settings ->
  // "Store category suggestions" -> AI suggestions. Runs AFTER
  // keywordSuggestAll so every item already has at least the free
  // suggestion (or null) as a fallback if the AI call fails or finds
  // nothing. Same bounded worker-pool pattern as ANALYSIS_CONCURRENCY /
  // PRICING_CONCURRENCY above -- this is still an OpenAI call per item, no
  // reason to fire up to 200 of them at once.
  const STORE_CATEGORY_AI_CONCURRENCY = 3;
  async function aiSuggestStoreCategoriesForAll(allResults: AiResult[]) {
    // Read the setting/categories from refs: items that finish before
    // Settings has loaded used to skip the AI pass (review item 20).
    if (!aiStoreCatRef.current || storeCategoriesRef.current.length === 0) return;
    const queue = allResults
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => !r.error && !r.pending);
    let cursor = 0;
    let cappedHit = false;
    async function worker() {
      while (cursor < queue.length) {
        const { r, i } = queue[cursor++];
        try {
          const match = await requestStoreCategoryAi(r);
          // Never replace a shelf the seller picked while the AI was thinking.
          if (match && !touchedFields.current[i]?.has("storeCategory")) setStoreCategoryChoice((prev) => ({ ...prev, [i]: match }));
        } catch (err) {
          if (isAiCap((err as Error).message)) cappedHit = true;
          // Otherwise leave whatever the free keyword match already set.
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(STORE_CATEGORY_AI_CONCURRENCY, queue.length) }, () => worker())
    );
    if (cappedHit) {
      setError((prev) =>
        prev ??
        "You've reached this month's AI usage limit -- some items only got the free keyword-based store category suggestion instead of AI's. You can still pick manually, or retry once it resets."
      );
    }
  }

  // Every photo's storage URL, uploading any that the background upload
  // hasn't finished (or that failed). Throws if a photo can't be uploaded.
  async function ensurePhotoUrls(indices: number[], onProgress?: (done: number) => void): Promise<string[]> {
    let done = 0;
    return mapLimit(indices, UPLOAD_CONCURRENCY, async (idx) => {
      let url = await waitForPhotoUrl(idx, 120_000);
      if (!url) {
        url = await retry(() => uploadThumbnail(uploadSource(photos[idx]), { key: photoKey(batchKey.current, idx) }), 3);
        uploadedPhotoUrls.current[idx] = url;
      }
      onProgress?.(++done);
      return url;
    });
  }

  // "Analyze in background": hands each item to the server queue as soon
  // as its photos are uploaded. After that the phone can be closed.
  async function handleAnalyzeInBackground() {
    setError(null);
    const batchId = crypto.randomUUID();
    const items = groups.map((g, i) => ({ i, g })).filter(({ g }) => g.length > 0);
    try {
      let sent = 0;
      const total = items.reduce((n, { g }) => n + g.length, 0);
      let uploaded = 0;
      for (let k = 0; k < items.length; k += 10) {
        const slice = items.slice(k, k + 10);
        const withUrls = [];
        for (const { i, g } of slice) {
          const urls = await ensurePhotoUrls(g.slice(0, MAX_ANALYSIS_PHOTOS), () => {
            uploaded++;
            setHandoff(`Uploading photos ${Math.min(uploaded, total)}/${total} — keep the app open until this finishes…`);
          });
          const sku = skuForItem(i, groups);
          const card = cardPhotoOf(g, cardPosRef.current, skuCardInfo);
          const skuPhoto = card === undefined ? undefined : photos[card]?.url ?? uploadedPhotoUrls.current[card];
          withUrls.push({ key: String(i).padStart(4, "0"), photoUrls: urls, ...(sku ? { sku } : {}), ...(skuPhoto ? { skuPhoto } : {}), skuCards: cardsForBatch });
        }
        const r = await enqueueItems(batchId, withUrls);
        if (r.available === false) throw new Error(r.message || "Background processing isn't available.");
        sent += withUrls.length;
        setHandoff(`Handed ${sent}/${items.length} items to the server…`);
        window.dispatchEvent(new Event("listflow:jobs-started"));
      }
      void dropRecovery();
      router.push(`/batches?batch=${batchId}`);
    } catch (err) {
      setError(`Couldn't hand the batch to the server: ${(err as Error).message}. Nothing was lost — you can retry, or analyze here.`);
    } finally {
      setHandoff(null);
    }
  }

  // "Group & analyze in background" from the upload step: uploads every
  // photo, then the server groups (or uses the markers) and analyzes.
  async function handleGroupInBackground() {
    setError(null);
    const batchId = crypto.randomUUID();
    try {
      // Groups known without the server's AI: ✂ / "new item" markers (incl.
      // the in-app camera's "Next item"), else the pauses between shots.
      let known: number[][] | null = null;
      if (anyManualMarks) known = buildGroupsFromDividers(manualDividers, newItemStarts, photos.length);
      // (A batch with no SKU photos goes to the server's look-alike grouping, cards off.)
      else if (!skuCardsOn) {
        setHandoff("Grouping by when each photo was taken…");
        const byTime = await groupByTime(makeThumb).catch(() => null);
        if (byTime) known = byTime.groups;
      }
      if (known) {
        const g = known;
        setGroups(g);
        // Reuse the per-item hand-off with the known groups.
        const items = g.map((grp, i) => ({ i, grp })).filter(({ grp }) => grp.length > 0);
        let up = 0;
        const total = items.reduce((n, { grp }) => n + grp.length, 0);
        const payload = [];
        for (const { i, grp } of items) {
          const urls = await ensurePhotoUrls(grp.slice(0, MAX_ANALYSIS_PHOTOS), () => setHandoff(`Uploading photos ${++up}/${total} — keep the app open until this finishes…`));
          payload.push({ key: String(i).padStart(4, "0"), photoUrls: urls });
        }
        for (let k = 0; k < payload.length; k += 50) {
          const r = await enqueueItems(batchId, payload.slice(k, k + 50));
          if (r.available === false) throw new Error(r.message || "Background processing isn't available.");
        }
      } else {
        const all = photos.map((_, i) => i);
        const urls = await ensurePhotoUrls(all, (d) => setHandoff(`Uploading photos ${d}/${all.length} — keep the app open until this finishes…`));
        // SKU cards: the server reads them with the same rules as this screen,
        // and holds any item it isn't sure about for a look (never moves photos).
        const r = await enqueueGroup(batchId, urls, { cards: cardsForBatch, times: groupingTimes(photos) });
        if (r.available === false) throw new Error(r.message || "Background processing isn't available.");
      }
      window.dispatchEvent(new Event("listflow:jobs-started"));
      void dropRecovery();
      router.push(`/batches?batch=${batchId}`);
    } catch (err) {
      setError(`Couldn't hand the batch to the server: ${(err as Error).message}. Nothing was lost — you can retry, or continue here.`);
    } finally {
      setHandoff(null);
    }
  }

  // Speed plan P1-2 auto-start: a moment after photos are picked (while they
  // are still uploading), look for SKU cards; a clean split (every item has
  // its own SKU, none oversized) goes straight to analysis -- no "Group" and
  // no "Analyze" tap. Anything less stops on the groups screen as before.
  // Settings: SKU card Off, or "Start analysing by itself" off, = old flow.
  const autoTriedFor = useRef(0);
  useEffect(() => {
    if (step !== "upload" || photos.length === 0 || !cardsForBatch || !speed.autoStart) return;
    if (anyManualMarks || cameraOpen || recoveredBatch !== false || handoff) return;
    if (partialPick || sortingStopped) return; // half a pick, or the seller said stop
    if (adding || pickerOpen) return; // more photos on their way: starting now would leave them out
    if (autoTriedFor.current === photos.length) return;
    const t = window.setTimeout(() => {
      autoTriedFor.current = photos.length;
      void handleGroupPhotos({ auto: true }).then((r) => (r?.clean ? handleAnalyzeBatch(r.groups) : undefined));
    }, 1500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-armed only by the photo count / switches
  }, [photos.length, step, cardsForBatch, speed.autoStart, anyManualMarks, cameraOpen, recoveredBatch, handoff, adding, pickerOpen, partialPick, sortingStopped]);

  // ---- Safe to leave (Dec 22, 2026) ----
  // The batch is on the server as "yours to finish if I go quiet": photos all
  // uploaded, sorting under way or about to start by itself. The server waits
  // while this page is alive (groupBackstopDecision).
  useEffect(() => {
    if (!serverFinish) { setServerReady(false); return; }
    let off = false;
    void (async () => {
      const sid = sessionIdRef.current;
      for (let k = 0; k < 8 && !off; k++) {
        if (k) await new Promise((r) => setTimeout(r, 5000));
        if (off || sessionClosed.current || serverTook.current) return;
        // The server copy must say so first, with every photo's link.
        if (sessionPayload.current) sessionSync.current.schedule(sid, sessionPayload.current);
        if (!(await sessionSync.current.flush()) || off) continue;
        groupBackstopFor.current = sid;
        const r = await enqueueGroupBackstop(sid).catch(() => null);
        if (r?.available && !off) { setServerReady(true); return; }
      }
    })();
    return () => { off = true; };
  }, [serverFinish, photos.length]);
  // "Still here", and right away when the app is opened again (the answer
  // says if the server took the batch meanwhile).
  useEffect(() => {
    if (!serverFinish) return;
    const beat = () => {
      if (document.visibilityState !== "visible" || sessionClosed.current || !sessionSync.current.written(sessionIdRef.current)) return;
      void sessionSync.current.heartbeat(sessionIdRef.current, doneKeysOf(resultsRef.current));
    };
    const t = window.setInterval(beat, HEARTBEAT_EVERY_MS);
    document.addEventListener("visibilitychange", beat);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", beat); };
  }, [serverFinish]);
  onServerTook.current = (t) => {
    if (left.current || serverTook.current || step === "review" || step === "results") return;
    serverTook.current = true;
    groupingAbort.current?.abort();
    recoveryLatest.current = null;
    if (recoveryWriteTimer.current !== null) { window.clearTimeout(recoveryWriteTimer.current); recoveryWriteTimer.current = null; }
    sessionSync.current.cancel();
    sessionClosed.current = true;
    const rest = leftoverPhotos(photosForRetry.current, t.photoIds);
    void (async () => {
      const snap = buildSnapshot.current?.();
      await clearBatchRecovery().catch(() => {});
      if (rest.length && snap) await saveBatchRecovery({ ...snap, step: "upload", photos: rest, groups: [], results: [], sessionId: crypto.randomUUID(), savedAt: Date.now(), serverFinish: null } as SessionSnapshot).catch(() => {});
      window.dispatchEvent(new Event("listflow:jobs-started"));
      router.push(`/batches?batch=${t.batchId}`);
    })();
  };
  // The one line that says whether the app can be closed now.
  const photosSaved = photos.filter((p) => !!p.url).length;
  const pendingItems = results.map((r, i) => (r?.pending ? i : -1)).filter((i) => i >= 0);
  const leave = leaveStatus({
    step, total: photos.length, saved: photosSaved, serverReady, starting: !!serverFinish, partial: !!partialPick,
    pending: pendingItems.length, alerts: typeof Notification !== "undefined" && Notification.permission === "granted",
    // backstopTick: re-read the ref each time more items are waiting on the server.
    covered: backstopTick >= 0 && pendingItems.every((i) => backstopKeys.current.has(itemKey(i)) || handedOff.current.has(i)),
  });

  // One analysed item -> its shipping estimate, store shelf (free keyword
  // match, then AI if on) and price lookup, right away (speed plan P1-2).
  // Pricing is still at most PRICING_CONCURRENCY at once (eBay Browse limits).
  const pricingLimiter = useRef(createLimiter(PRICING_CONCURRENCY));
  /** Items whose first photo was already set (by the AI pick or by the seller). */
  const coverChosen = useRef<Set<number>>(new Set());
  // Auto-crop of the main photo (Sel, Dec 17: wall / carpet showing round the
  // item). The AI marks the whole item on its cover pick; the photo is cut to
  // that box plus a little room, toward a square (coverCropRect). Follows the
  // "Auto-fix new photos" switch. The uncropped photo stays as the original
  // ("Use original" in the editor). The cropped copy is uploaded under its own
  // name, which also sends eBay a fresh copy. Any failure leaves the photo as it was.
  const autoCropped = useRef<Set<number>>(new Set());
  /** The AI's box around the item, per photo (Crop screen: Fit item). */
  const itemBoxes = useRef(new Map<number, CoverBox>());
  async function autoCropCover(result: AiResult) {
    const idx = result.coverBoxPhotoId;
    const box = parseCoverBox(result.coverBox);
    if (typeof idx === "number" && box) itemBoxes.current.set(idx, box);
    if (typeof idx !== "number" || !box || !photoFixOn.current) return;
    if (result.mixedItems === true || result.mixedItems === "true") return;
    if (autoCropped.current.has(idx)) return;
    autoCropped.current.add(idx);
    // An upload already on its way finishes first, so its link is the uncropped photo.
    const pending = uploadPromises.current[idx];
    if (pending) await pending.catch(() => undefined);
    const held = photosForRetry.current[idx]?.blob;
    const link = photosForRetry.current[idx]?.url ?? uploadedPhotoUrls.current[idx];
    // Big batches let go of the full picture: crop the server copy. Older
    // recovered photos (small batches) stay as they are.
    const src = held ?? (link && photosForRetry.current.length > KEEP_FULL_PHOTOS_MAX ? await fetch(link).then((x) => (x.ok ? x.blob() : null), () => null) : null);
    if (!src) return;
    const out = await cropPhotoBlob(src, (w, h) => coverCropRect(box, w, h), { thumbDim: THUMB_DIMENSION });
    if (!out) return;
    // Only the main photo: the seller may have picked another cover meanwhile.
    if (!groupsRef.current.some((g) => g[0] === idx)) return;
    try {
      await applyCroppedPhoto(idx, held, out, "fit", src);
    } catch {
      // the photo stays as it was
    }
  }
  /**
   * Puts a cropped copy in place of photo `idx` (auto-crop or the Crop
   * screen): uploads it under its own name (fresh eBay copy too), keeps the
   * untouched photo as the original ("Use original"), re-syncs the draft.
   * Throws if the upload fails; does nothing if the photo changed meanwhile.
   */
  async function applyCroppedPhoto(idx: number, src: Blob | undefined, out: { blob: Blob; thumb: Blob | null }, tag: string, uncropped: Blob | undefined = src) {
    const url = await retry(() => uploadThumbnail(out.blob, { key: `${photoKey(batchKey.current, idx)}-${tag}` }), 3);
    const now = photosForRetry.current[idx];
    // The full picture may have been let go meanwhile (big batch): still the same photo.
    const changed = (p: SlotImage) => !!p.blob && p.blob !== src;
    if (!now || changed(now)) return;
    const oldUrl = uploadedPhotoUrls.current[idx] ?? now.url;
    // Auto-fixed or already-cropped photos keep their untouched original; others keep this one.
    const hadOriginal = !!(now.originalBlob || now.original || uploadedOriginalUrls.current[idx]);
    if (!hadOriginal && oldUrl) uploadedOriginalUrls.current[idx] = oldUrl;
    uploadedPhotoUrls.current[idx] = url;
    uploadPromises.current[idx] = Promise.resolve(url);
    const previewUrl = URL.createObjectURL(out.blob);
    const thumbUrl = out.thumb ? URL.createObjectURL(out.thumb) : undefined;
    setPhotos((prev) => prev.map((p, k) => (k !== idx || changed(p) ? p : {
      ...p,
      blob: out.blob,
      previewUrl,
      url,
      autoCropped: true,
      uncropped: p.uncropped ?? uncropped,
      ...(hadOriginal || !uncropped ? {} : { originalBlob: uncropped }),
      ...(out.thumb ? { thumbBlob: out.thumb, thumbUrl } : {}),
    })));
    const g = groupsRef.current.findIndex((gr) => gr.includes(idx));
    if (g >= 0) queueEditSync(g);
  }
  // Crop screen (Select bar, 1 photo picked). Starts from the photo before
  // any crop, so an auto-crop can be widened again.
  async function openCrop(idx: number) {
    const p = photosForRetry.current[idx];
    if (!p) return;
    try {
      const source: Blob = p.uncropped ?? p.blob ?? (await fetch(p.url ?? uploadedPhotoUrls.current[idx] ?? p.previewUrl).then((r) => (r.ok ? r.blob() : Promise.reject(new Error("load")))));
      setCropTarget({ idx, source, current: p.blob, box: itemBoxes.current.get(idx) ?? null });
    } catch {
      setError("Couldn't open that photo to crop. Check your signal and try again.");
    }
  }
  function finishItem(result: AiResult, i: number) {
    // AI's first-photo pick (Sel, Dec 10): move it to the front once, unless
    // the seller already chose a cover for this item.
    const cover = result.coverPhotoId;
    if (typeof cover === "number" && !coverChosen.current.has(i)) {
      coverChosen.current.add(i);
      setGroups((prev) => prev.map((g, gi) => (gi === i && g.includes(cover) && g[0] !== cover ? [cover, ...g.filter((x) => x !== cover)] : g)));
      queueEditSync(i); // a draft saved before this pick gets the new order too
    }
    void autoCropCover(result);
    // Optional default cost for this item type (Settings; blank = none). Never overwrites a typed cost.
    const dc = defaultCostFor(speed, result.itemType);
    if (dc !== null) setCosts((prev) => (prev[i] ? prev : { ...prev, [i]: String(dc) }));
    const est = estimateShipping(result.itemType, result.size, result.material);
    setHeavyItems((prev) => ({ ...prev, [i]: est.isHeavy }));
    const tpl = templateFor(speed, result.itemType);
    if (tpl?.storeCategoryId) {
      // Template shelf wins over the keyword guess (Sel's own rule for this type).
      const c = storeCategories.find((x) => x.id === tpl.storeCategoryId) ?? { id: tpl.storeCategoryId, name: tpl.storeCategoryName ?? "", path: tpl.storeCategoryName ?? "" };
      setStoreCategoryChoice((prev) => (prev[i] ? prev : { ...prev, [i]: c }));
    } else {
      const one: AiResult[] = [];
      one[i] = result;
      keywordSuggestAll(one);
      void aiSuggestStoreCategoriesForAll(one);
    }
    // Priced with the AI answer already: no second lookup.
    if (!result.pricing || result.pricing.noData) void pricingLimiter.current.run(() => fetchOnePricing(result, i));
  }

  useEffect(() => {
    if (!resumePrices) return;
    setResumePrices(null);
    for (const i of resumePrices) {
      void pricingLimiter.current.run(async () => {
        const r = resultsRef.current[i];
        if (r && !r.pricing) await fetchOnePricing(r, i);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per restore
  }, [resumePrices]);

  // Speed plan P2: called as the page is hidden. Items mid-analysis whose
  // photos are uploaded go to the server queue (sendBeacon survives the
  // page being suspended); the page then leaves them alone.
  useEffect(() => {
    handoffOnHide.current = () => {
      if (bgAvailable !== true || step !== "results") return;
      const items = itemsToHandOff(
        resultsRef.current, groupsRef.current,
        (idx) => uploadedPhotoUrls.current[idx] ?? photosForRetry.current[idx]?.url,
        (i) => customSkus[i] || (groupsRef.current[i] ?? []).map((idx) => skuByPhoto.current[idx]).find(Boolean),
        handedOff.current, MAX_ANALYSIS_PHOTOS,
      );
      if (!items.length) return;
      const batchId = serverBatchId.current ?? crypto.randomUUID();
      // Only items the browser actually accepted are the server's now (big batches go in several beacons).
      const sentKeys = new Set(beaconEnqueue(batchId, items.map(({ key, photoUrls, sku }) => ({ key, photoUrls, ...(sku ? { sku } : {}), skuCards: cardsForBatch }))));
      const sent = items.filter((it) => sentKeys.has(it.key));
      if (!sent.length) return;
      serverBatchId.current = batchId;
      for (const it of sent) handedOff.current.add(it.i);
      setServerHandoff((prev) => ({ batchId, count: (prev?.batchId === batchId ? prev.count : 0) + sent.length }));
    };
  });

  // ---- No work lost (Dec 2026): analysis backstops ----
  // While this page analyses items itself, each item (once its photos are
  // uploaded) also waits on the server as a backstop. The server leaves it
  // alone while this page is alive (heartbeat) and finishes it only if the
  // page goes quiet: phone died, tab killed, app crashed.
  const backstopBuffer = useRef<Array<{ i: number; key: string; photoUrls: string[]; sku?: string; skuCards?: boolean }>>([]);
  const backstopTimer = useRef<number | null>(null);
  function skuForItem(i: number, groupList: number[][] = groupsRef.current): string | undefined {
    // Emptied (dropped as already used, or by the seller) = no SKU. It used to
    // fall back to the photo's number, so the review said "ready" for an item
    // that List then refused for having no SKU (Dec 30).
    const sku = customSkus[i] !== undefined ? customSkus[i] : (groupList[i] ?? []).map((idx) => skuByPhoto.current[idx]).find(Boolean);
    return sku && /^[A-Za-z0-9]{1,50}$/.test(sku) ? sku : undefined;
  }
  // "Number these items" (Dec 22): a batch with no SKU photos gets its SKUs
  // in one tap, in item order, from the start the seller typed.
  const unnumbered = skuCardsOn && groups.length > 0 && (noCardsBatch || !groups.some((_, i) => !!skuForItem(i)))
    ? groups.map((g, i) => (g.length > 0 && listStatus[i] !== "listed" && !skuForItem(i) ? i : -1)).filter((i) => i >= 0)
    : [];
  async function numberBatchItems(start: string): Promise<string | null> {
    const first = start.trim();
    if (!/^\d{1,9}$/.test(first)) return "Type a number to start from.";
    const ask: string[] = [];
    for (let k = 0; k < groups.length + 40; k++) ask.push(String(Number(first) + k).padStart(first.length, "0"));
    let taken = new Set<string>();
    try {
      const u = await apiFetch<{ used?: Array<{ sku: string }> }>(`/api/drafts/skus?codes=${encodeURIComponent(ask.join(","))}`, { timeoutMs: 10_000 });
      taken = new Set((u.used ?? []).map((x) => x.sku));
    } catch {
      return "Couldn't check which numbers are free. Check your signal and try again.";
    }
    // Items that keep what they have: a SKU already, already listed, or empty.
    const keep: Record<number, string | undefined> = {};
    groups.forEach((g, i) => { keep[i] = skuForItem(i) ?? (g.length === 0 || listStatus[i] === "listed" ? `__skip${i}` : undefined); });
    const out = numberItems(first, groups.length, keep, taken);
    if (!out) return "Type a number to start from.";
    const changed = unnumbered.filter((i) => out[i] && !out[i].startsWith("__skip"));
    setCustomSkus((prev) => {
      const next = { ...prev };
      for (const i of changed) next[i] = out[i];
      return next;
    });
    // Numbering is a step of its own, not a mistake the seller fixed.
    for (const i of changed) markEdited(i);
    return null;
  }
  async function flushBackstops(): Promise<void> {
    backstopTimer.current = null;
    if (sessionClosed.current || bgRef.current !== true) { backstopBuffer.current = []; return; }
    const sid = sessionIdRef.current;
    // A backstop must be able to find this batch's server copy, or it would
    // think the page is gone. No copy yet (or the table isn't there): wait.
    if (!sessionSync.current.written(sid)) {
      await sessionSync.current.flush();
      if (!sessionSync.current.written(sid)) {
        if (backstopBuffer.current.length) backstopTimer.current = window.setTimeout(() => void flushBackstops(), 5000);
        return;
      }
    }
    const items = backstopBuffer.current.splice(0).filter((it) =>
      resultsRef.current[it.i]?.pending && !handedOff.current.has(it.i) && !backstopKeys.current.has(it.key));
    if (!items.length) return;
    const batchId = serverBatchId.current ?? (serverBatchId.current = crypto.randomUUID());
    try {
      const r = await enqueueBackstops(batchId, sid, items.map(({ key, photoUrls, sku, skuCards }) => ({ key, photoUrls, ...(sku ? { sku } : {}), ...(skuCards ? { skuCards } : {}) })));
      if (r?.available === false) return;
      for (const it of items) backstopKeys.current.add(it.key);
      setBackstopTick((n) => n + 1);
      // The server copy must know the queue batch, or a reopened batch can't find its backstops.
      if (sessionPayload.current) { sessionSync.current.schedule(sid, sessionPayload.current); void sessionSync.current.flush(); }
    } catch {
      // Offline: put them back and try again shortly.
      backstopBuffer.current.push(...items);
      if (!backstopTimer.current) backstopTimer.current = window.setTimeout(() => void flushBackstops(), 10_000);
    }
  }
  function armBackstops(indices: number[], groupList: number[][]) {
    if (bgRef.current !== true || sessionClosed.current) return;
    for (const i of indices) {
      const key = itemKey(i);
      const g = (groupList[i] ?? []).slice(0, MAX_ANALYSIS_PHOTOS);
      if (!g.length || backstopKeys.current.has(key)) continue;
      void Promise.all(g.map((idx) => waitForPhotoUrl(idx, 180_000))).then((urls) => {
        if (urls.some((u) => !u)) return; // photos never uploaded: nothing the server could do
        if (!resultsRef.current[i]?.pending) return; // already finished here
        backstopBuffer.current.push({ i, key, photoUrls: urls as string[], sku: skuForItem(i, groupList), skuCards: cardsForBatch });
        if (!backstopTimer.current) backstopTimer.current = window.setTimeout(() => void flushBackstops(), 1500);
      });
    }
  }
  // "Still here" while items are being analysed, so backstops keep waiting.
  const anyPending = step === "results" && results.some((r) => r?.pending);
  useEffect(() => {
    if (!anyPending || bgAvailable !== true) return;
    const t = window.setInterval(() => {
      if (document.visibilityState !== "visible" || sessionClosed.current) return;
      const sid = sessionIdRef.current;
      if (!sessionSync.current.written(sid)) return;
      void sessionSync.current.heartbeat(sid, doneKeysOf(resultsRef.current));
    }, HEARTBEAT_EVERY_MS);
    return () => window.clearInterval(t);
  }, [anyPending, bgAvailable]);

  // Items a reload / crash left mid-analysis: the ones the server already
  // took over show as "Finishing on the server"; the rest are analysed here
  // again (with fresh backstops). Runs once per recovered batch.
  useEffect(() => {
    if (!resumePending || bgAvailable === null) return;
    const idxs = resumePending;
    setResumePending(null);
    void (async () => {
      const serverHas = new Set<string>();
      if (bgAvailable && serverBatchId.current) {
        try {
          const d = await fetchBatches(serverBatchId.current);
          for (const j of d.jobs ?? []) if (j.kind === "analyze" && j.status !== "canceled") serverHas.add(j.item_key);
        } catch {
          /* offline: analyse here */
        }
      }
      const taken = idxs.filter((i) => serverHas.has(itemKey(i)));
      if (taken.length && serverBatchId.current) {
        for (const i of taken) handedOff.current.add(i);
        setServerHandoff({ batchId: serverBatchId.current, count: handedOff.current.size });
      }
      const local = idxs.filter((i) => !serverHas.has(itemKey(i)) && resultsRef.current[i]?.pending);
      if (!local.length) return;
      armBackstops(local, groupsRef.current);
      let done = 0;
      setAnalyzingProgress({ done: 0, total: local.length });
      await mapLimit(local, ANALYSIS_CONCURRENCY, async (i) => {
        if (handedOff.current.has(i)) return;
        const data = await analyzeItem(groupsRef.current[i] ?? [], photosForRetry.current);
        if (handedOff.current.has(i)) return;
        const raw: AiResult = data.results?.[0] ?? { itemType: "", brand: "", color: "", size: "", condition: "Good - minor flaws", flaws: "", suggestedTitle: "", error: data.error || "Analysis failed" };
        const result: AiResult = raw.error ? raw : applyTemplateSpecifics(raw, templateFor(speed, raw.itemType));
        setResults((prev) => { const next = [...prev]; next[i] = result; return next; });
        if (!result.error) finishItem(result, i);
        setAnalyzingProgress({ done: ++done, total: local.length });
      });
      setAnalyzingProgress(null);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot per recovered batch
  }, [resumePending, bgAvailable]);

  // groupsArg: the auto-start passes the groups it just made (state hasn't re-rendered yet).
  async function handleAnalyzeBatch(groupsArg?: number[][]) {
    if (left.current) return; // the page is gone: the server reads this batch
    const groups = groupsArg ?? groupsRef.current ?? [];
    setError(null);
    // The server may be waiting to sort this batch itself (safe to leave):
    // it stands down first, so no item is ever read and saved twice.
    if (groupBackstopFor.current === sessionIdRef.current && !sessionClosed.current) {
      let claimed: Awaited<ReturnType<typeof sessionSync.current.claim>> = "fail";
      for (let k = 0; k < 3 && claimed === "fail"; k++) {
        if (k) await new Promise((r) => setTimeout(r, 1500));
        claimed = await sessionSync.current.claim(sessionIdRef.current);
      }
      if (serverTook.current) return;
      if (claimed === "fail") {
        setError("Weak signal: couldn't start reading your items. Your photos are saved. Tap Analyze to try again.");
        return;
      }
      groupBackstopFor.current = null;
    }
    // A different set of items than the last analysis (or the first run on
    // this page): start every per-item field from scratch. Re-analyzing the
    // very same items keeps their draft rows so nothing is duplicated.
    if (!sameGroups(analyzedGroups.current, groups)) resetPerItemState();
    else {
      setStoreCategoryChoice({}); coverChosen.current = new Set();
      setListStatus({});
      setListErrors({}); setDupMatches({}); setDupDismissed({}); dupChecked.current = {};
      setListFieldErrors({});
      setCheckStatus({});
      setSaveStatus({});
    }
    analyzedGroups.current = groups.map((g) => [...g]);
    // SKUs read from the cards (resetPerItemState above clears per-item
    // fields; before the speed plan that silently dropped them too).
    const cardSkus: Record<number, string> = {};
    groups.forEach((g, i) => {
      const code = g.map((idx) => skuByPhoto.current[idx]).find(Boolean);
      if (code) cardSkus[i] = code;
    });
    if (Object.keys(cardSkus).length) setCustomSkus((prev) => ({ ...cardSkus, ...prev }));
    setBatchCancelled(false);
    setBatchPaused(false);
    cancelRef.current = false;
    pauseRef.current = false;
    setAnalyzingProgress({ done: 0, total: groups.length });

    const allResults: AiResult[] = new Array(groups.length);

    // Put every item on screen right away, each as a placeholder "still
    // analyzing" card, instead of blocking the whole screen behind one
    // spinner until the slowest item in the batch finishes. Items are
    // analyzed ANALYSIS_CONCURRENCY at a time below, so the first few are
    // usually done well before the last — no reason to make the user
    // wait to start reviewing/editing them.
    const pendingResult: AiResult = {
      itemType: "",
      brand: "",
      color: "",
      size: "",
      condition: "Good - minor flaws",
      flaws: "",
      suggestedTitle: "",
      pending: true,
    };
    setResults(groups.map(() => ({ ...pendingResult })));
    resultsRef.current = groups.map(() => ({ ...pendingResult }));
    setStep("results");
    setUndoStack([]);
    exitSelect();
    // No work lost: if the phone dies mid-analysis, the server finishes the rest.
    // A fresh queue batch per analysis run (old backstops would carry old groups).
    if (serverBatchId.current && backstopKeys.current.size && handedOff.current.size === 0) void cancelServerBatch(serverBatchId.current).catch(() => {});
    if (handedOff.current.size === 0) serverBatchId.current = null;
    backstopKeys.current = new Set();
    armBackstops(groups.map((_, i) => i), groups);

    // A few items analyzed at once instead of strictly one at a time — the
    // same bounded worker-pool pattern already used for pricing lookups
    // below (see PRICING_CONCURRENCY) and for bulk eBay listing. Kept
    // conservative rather than "as many as possible": the real ceiling here
    // is OpenAI's per-minute token budget on the account, not network
    // throughput, and analyze-batch's own retry/backoff
    // (src/app/api/analyze-batch/route.ts) still catches anything that
    // slips past this. Side benefit over the old sequential loop: one
    // item's network hiccup no longer aborts the whole batch — each item
    // now fails on its own instead of taking every other item down with it.
    let doneCount = 0;

    async function analyzeOne(i: number) {
      if (handedOff.current.has(i)) return;
      // Analysed while the camera was still open? Use that answer (speed plan Phase 3).
      const gk = groupKey(groups[i]);
      // Still waiting in the early line: skip it there and analyse here now.
      const skipEarly = preNotStarted.current.get(gk);
      if (skipEarly) { skipEarly(); preAnalyzed.current.delete(gk); }
      const early = preAnalyzed.current.get(gk);
      if (early) preAnalyzed.current.delete(gk);
      const earlyData = early ? await early.catch(() => null) : null;
      const data = earlyData?.results?.[0] && !earlyData.results[0].error ? earlyData : await analyzeItem(groups[i]);
      // Handed to the server while this was running: the server's copy wins.
      if (handedOff.current.has(i)) return;

      const raw: AiResult = !data.results
        ? { itemType: "", brand: "", color: "", size: "", condition: "Good - minor flaws", flaws: "", suggestedTitle: "", error: data.error || "Analysis failed" }
        : data.results[0];
      // Speed plan P3-2: the item type's template fills specifics that are always the same.
      const result: AiResult = raw.error ? raw : applyTemplateSpecifics(raw, templateFor(speed, raw.itemType));
      allResults[i] = result;

      // Reveal this item the moment it's done rather than waiting for the
      // whole batch — the results screen is already up (see above), so
      // this just swaps that one item's placeholder card for the real one.
      setResults((prev) => {
        const next = [...prev];
        next[i] = result;
        return next;
      });

      doneCount++;
      setAnalyzingProgress({ done: doneCount, total: groups.length });
      // Speed plan P1-2: finish this item now (shipping estimate, shelf,
      // price) instead of waiting for the slowest item in the batch.
      if (!result.error && !result.pending) finishItem(result, i);
    }

    try {
      let cursor = 0;
      async function worker() {
        while (cursor < groups.length) {
          await waitForBatchResume();
          if (cancelRef.current) return;
          // Re-check after the await: another worker may have taken the last item meanwhile.
          if (cursor >= groups.length) return;
          const i = cursor++;
          await analyzeOne(i);
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(ANALYSIS_CONCURRENCY, groups.length) }, () => worker())
      );

      // One clear banner instead of the same "usage limit" message just
      // repeating on every affected item's card -- a seller scanning a
      // 40-item results screen could easily miss that they're all the
      // same cause. Per-item Retry buttons (rendered below for any item
      // with .error set) still work once the cap resets.
      const cappedCount = allResults.filter((r) => isAiCap(r.error)).length;
      const dailyCapped = allResults.some((r) => isDailyCap(r.error));
      if (cappedCount > 0) {
        setError(
          dailyCapped
            ? `You've reached today's AI safety limit -- ${cappedCount} item${cappedCount !== 1 ? "s" : ""} below couldn't be analyzed. It resets at midnight UTC; retry them then.`
            : `You've reached this month's AI usage limit -- ${cappedCount} item${cappedCount !== 1 ? "s" : ""} below couldn't be analyzed. It resets on the 1st; retry them (or this whole batch) once it does.`
        );
      }

      // Shipping estimate, store shelf and price already ran per item (finishItem).
    } catch (err) {
      // Each item already catches and records its own failure inside
      // analyzeOne, so this only fires for something unexpected outside
      // that — leave whatever's already on screen (a mix of finished and
      // still-pending items) as it is rather than yanking the user back
      // to the grouping screen and losing that progress.
      setError((err as Error).message);
    } finally {
      setAnalyzingProgress(null);
    }
  }

  // Pricing lookups hit eBay's Browse API (and its own app-token endpoint)
  // per item. Firing all of them at once for a large batch — unlike the
  // deliberately sequential, rate-limit-aware AI analysis pass — risked
  // bursting well past what eBay's Browse API tolerates. Cap how many run
  // concurrently instead (pricingLimiter, PRICING_CONCURRENCY).

  async function fetchOnePricing(result: AiResult, i: number) {
    return timed(timingsRef.current, "pricing", () => fetchOnePricingInner(result, i)).finally(bumpTimings);
  }
  /**
   * The photo eBay's image search looks at: a small copy made here while the
   * full picture is on the phone, else the uploaded photo's link (the server
   * reads it, so the phone downloads nothing). Batches over
   * KEEP_FULL_PHOTOS_MAX let go of full pictures, and this used to draw their
   * dead preview: 16 of 21 items were priced without a photo (Dec 23, 2026).
   */
  async function priceSearchPhoto(idx: number): Promise<PriceSearchPhoto | undefined> {
    const p = photosForRetry.current[idx] ?? photos[idx];
    if (!p) return undefined;
    // Its own address for the picture: the preview's one may be released any moment.
    const own = p.blob ? URL.createObjectURL(p.blob) : null;
    const local = own ?? (/^(blob|data):/i.test(p.previewUrl) ? p.previewUrl : null);
    if (local) {
      const image = await withTimeout(resizeFromDataUrl(local, 512, 0.7).then((r) => r.dataUrl.split(",")[1] || null, () => null), 8000, () => null);
      if (own) URL.revokeObjectURL(own);
      if (image) return { image };
    }
    const link = p.url ?? uploadedPhotoUrls.current[idx];
    if (link) return { imageUrl: link };
    const small = p.thumbBlob ? await blobToBase64(p.thumbBlob).catch(() => "") : "";
    return small ? { image: small } : undefined;
  }
  async function pricingPhotoFor(i: number): Promise<PriceSearchPhoto | undefined> {
    const first = (groupsRef.current[i] ?? groups[i] ?? [])[0];
    return first === undefined ? undefined : priceSearchPhoto(first);
  }
  async function fetchOnePricingInner(result: AiResult, i: number) {
    const photo = await pricingPhotoFor(i);
    try {
      const pricing = await apiFetch<PriceSuggestion>("/api/pricing/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: result.suggestedTitle,
          brand: result.brand,
          condition: result.condition,
          ...photo,
          isHeavy: heavyItems[i] ?? estimateIsHeavy(result.itemType, result.material),
          itemType: result.itemType,
          size: result.size,
          shippingMode: defaultShippingMode,
          ownHistory: true,
        }),
      }).catch(() => null);
      if (!pricing) return;
      setResults((prev) => {
        const next = [...prev];
        next[i] = { ...next[i], pricing };
        return next;
      });
      // A draft saved before the price came back (the first save runs right
      // after the AI answer) gets the real price and its source too.
      if (draftIdRef.current[i] || i in saveChain.current) queueEditSync(i);
    } catch {
      // leave pricing unset — the UI already falls back to the mock estimate
    }
  }

  function handleRetryPricing(index: number) {
    setRetryingPricing((prev) => ({ ...prev, [index]: true }));
    setResults((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], pricing: undefined };
      return next;
    });
    const result = results[index];
    pricingPhotoFor(index).then((photo) => apiFetch<PriceSuggestion>("/api/pricing/suggest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: result.suggestedTitle, brand: result.brand, condition: result.condition, ...photo, itemType: result.itemType, size: result.size, shippingMode: defaultShippingMode, ownHistory: true }),
    })
      .then((pricing: PriceSuggestion | null) => {
        setResults((prev) => {
          const next = [...prev];
          next[index] = {
            ...next[index],
            pricing: pricing ?? { noData: true, suggestedPrice: 0, avgSold: 0, activeRangeLow: 0, activeRangeHigh: 0, sellOdds: "Low", comparableSoldCount: 0, comparableActiveCount: 0 },
          };
          return next;
        });
      })
      .catch(() => {
        setResults((prev) => {
          const next = [...prev];
          next[index] = {
            ...next[index],
            pricing: { noData: true, suggestedPrice: 0, avgSold: 0, activeRangeLow: 0, activeRangeHigh: 0, sellOdds: "Low", comparableSoldCount: 0, comparableActiveCount: 0 },
          };
          return next;
        });
      })
      .finally(() => setRetryingPricing((prev) => ({ ...prev, [index]: false }))));
  }

  /** Reads item `index` again. Returns the error text, or null when it worked. */
  async function handleRetry(index: number): Promise<string | null> {
    setRetrying((prev) => ({ ...prev, [index]: true }));
    setRedoNotes((n) => { if (!(index in n)) return n; const c = { ...n }; delete c[index]; return c; });

    try {
      const group = groups[index] ?? [];
      const data = await analyzeItem(group);

      if (!data.results) {
        throw new Error(data.error || "Retry failed");
      }

      const retryResult: AiResult = data.results[0];
      delete aiSnapshots.current[index]; // a fresh AI answer is the new baseline (Phase 0)
      setResults((prev) => {
        const next = [...prev];
        next[index] = retryResult;
        return next;
      });
      if (retryResult.error) return retryResult.error; // nothing to save or price
      // A saved item gets the new answer in its draft too.
      autoSaveTries.current[index] = 0;
      if (draftIdRef.current[index]) queueEditSync(index);
      setStoreCategoryChoice((prev) => ({
        ...prev,
        [index]: matchStoreCategoryByKeyword(
          { title: retryResult.suggestedTitle, itemType: retryResult.itemType, brand: retryResult.brand },
          storeCategories
        ),
      }));
      if (aiStoreCategorySuggestions) {
        requestStoreCategoryAi(retryResult)
          .then((match) => {
            if (match) setStoreCategoryChoice((prev) => ({ ...prev, [index]: match }));
          })
          .catch(() => {});
      }
      const retryPhoto = await pricingPhotoFor(index);
      apiFetch<PriceSuggestion>("/api/pricing/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: retryResult.suggestedTitle,
          brand: retryResult.brand,
          condition: retryResult.condition,
          ...retryPhoto,
          itemType: retryResult.itemType,
          size: retryResult.size,
          shippingMode: defaultShippingMode,
          ownHistory: true,
        }),
      })
        .then((pricing: PriceSuggestion | null) => {
          if (!pricing) return;
          setResults((prev) => {
            const next = [...prev];
            next[index] = { ...next[index], pricing };
            return next;
          });
        })
        .catch(() => {});
      return null;
    } catch (err) {
      setResults((prev) => {
        const next = [...prev];
        const cur = next[index];
        // A Redo that fails keeps the good answer the card already had.
        if (cur && !cur.error && !cur.pending && cur.suggestedTitle) {
          setRedoNotes((n) => ({ ...n, [index]: "Redo didn't get through, so the card kept its answer. Try again on a better signal." }));
          return prev;
        }
        next[index] = { ...cur, error: (err as Error).message };
        return next;
      });
      return (err as Error).message || "Retry failed";
    } finally {
      setRetrying((prev) => ({ ...prev, [index]: false }));
    }
  }

  // `silent` is set by the auto-save effect below: it persists the item
  // the instant its AI analysis lands, without flipping saveStatus to the
  // "saving"/"saved" states the explicit Save button and the disabled={}
  // field locks key off. That keeps every field editable exactly as
  // before an explicit save, while guaranteeing there's already a real
  // draft row (with photos uploaded) in the database if the seller gets
  // distracted, navigates away, or loses their connection before ever
  // touching "Save draft".
  async function handleSaveDraft(index: number, opts?: { silent?: boolean }): Promise<string | null> {
    // One save at a time per item (no work lost, Dec 2026): edits now sync in
    // the background, and two overlapping saves of the same draft would
    // conflict on its version (or, before it exists, make two drafts).
    const prev = saveChain.current[index] ?? Promise.resolve();
    const run = prev.catch(() => {}).then(() => timed(timingsRef.current, "save", () => handleSaveDraftInner(index, opts)).finally(bumpTimings));
    saveChain.current[index] = run;
    return run;
  }
  saveDraftRef.current = handleSaveDraft;
  handleRetryRef.current = handleRetry;
  runEditSyncRef.current = runEditSync;

  // ---- No work lost (Dec 2026): review edits go to the draft as you type ----
  // Before, an edit on the review screen stayed on the phone ("Backed up")
  // until Save / List. Now it is written to the item's draft ~2 s after the
  // last keystroke (silently: fields stay editable), and right away when the
  // app is hidden.
  function queueEditSync(i: number) {
    editDirty.current.add(i);
    if (editSyncTimer.current !== null) window.clearTimeout(editSyncTimer.current);
    editSyncTimer.current = window.setTimeout(runEditSync, EDIT_SYNC_MS);
  }
  function runEditSync() {
    if (editSyncTimer.current !== null) { window.clearTimeout(editSyncTimer.current); editSyncTimer.current = null; }
    const items = [...editDirty.current];
    editDirty.current.clear();
    for (const i of items) {
      if (listedRef.current[i] || removedRef.current[i]) continue;
      // Not saved yet and no save running: the first save (right after
      // analysis) is built from what's on screen then, so it carries the edit.
      // A first save already running was built before the edit: queue
      // another behind it (it runs as an update once the draft exists).
      if (!draftIdRef.current[i] && !saveChain.current[i]) continue;
      void saveDraftRef.current(i, { silent: true }).then((id) => {
        if (id) { delete editSyncTries.current[i]; return; }
        // Offline / server hiccup: keep it and try again, a few times.
        const n = (editSyncTries.current[i] ?? 0) + 1;
        editSyncTries.current[i] = n;
        if (n >= SAVE_RETRY_LIMIT) return;
        editDirty.current.add(i);
        if (editSyncTimer.current === null) editSyncTimer.current = window.setTimeout(runEditSync, 15_000);
      });
    }
  }
  async function handleSaveDraftInner(index: number, opts?: { silent?: boolean }): Promise<string | null> {
    // NOTE: this used to short-circuit with `if (draftIds[index]) return
    // draftIds[index];`, and handleListOnEbay only ever called this when
    // no draft existed yet — so editing a row in the results table (title,
    // condition, brand, color, size, flaws are all editable above) after
    // "Save all drafts" had already run meant the edit never reached the
    // database at all, and /api/ebay/list reads the draft straight from
    // there. Now every call does a real, full sync — POST once to create,
    // PATCH every time after — and handleListOnEbay always calls this
    // first so a listing attempt is always built from what's on screen.
    const silent = opts?.silent ?? false;
    // Already on eBay: nothing here may overwrite it (edit it from Inventory).
    if (listedRef.current[index]) return draftIds[index] ?? null;
    // Deleted on another device since this batch was saved: don't bring it back.
    if (removedRef.current[index]) {
      if (!silent) setSaveErrors((prev) => ({ ...prev, [index]: REMOVED_ELSEWHERE }));
      return null;
    }
    if (!silent) {
      setSaveStatus((prev) => ({ ...prev, [index]: "saving" }));
    }

    try {
      const result = results[index];
      const group = groups[index] ?? [];
      const existingId = draftIds[index] ?? draftIdRef.current[index];

      const hasRealPricing = result.pricing && !result.pricing.noData;
      const suggestion: PriceSuggestion =
        (hasRealPricing ? result.pricing : null) ??
        getPriceSuggestion(result.condition, Boolean(result.flaws && result.flaws.trim().length > 0), heavyItems[index] ?? estimateIsHeavy(result.itemType, result.material), result.itemType, result.size, defaultShippingMode);
      // What's in the Price / Lowest offer boxes. An explicit save with an
      // invalid value stops here (inline error); a silent auto-save just
      // leaves that field as it was.
      const priceCheck = checkPriceAndFloor(priceTextFor(index, suggestion), floorTextFor(index, suggestion));
      if (!silent && !priceCheck.ok) {
        setSaveErrors((prev) => ({ ...prev, [index]: priceCheck.priceError ?? `Lowest offer: ${priceCheck.floorError}` }));
        setSaveStatus((prev) => ({ ...prev, [index]: "error" }));
        return null;
      }
      const priceOk = !priceCheck.priceError && priceCheck.price !== null;

      // Upload each photo in the group that hasn't already been uploaded
      // (see uploadedPhotoUrls above); first becomes the thumbnail. Only
      // overwrite photoUrls/thumbnailUrl on a re-save if something actually
      // uploaded (or was cached) this time — an empty result shouldn't wipe
      // out photos a previous save already stored. Each photo's upload is
      // independent of the others, so they run concurrently instead of one
      // at a time — with up to MAX_PHOTOS_PER_ITEM (6) photos per item
      // across a 40-item batch, sequential uploads used to mean hundreds of
      // Supabase Storage round trips, and now that handleSaveDraft can run
      // several times per item (auto-save, explicit save, list-on-eBay's
      // internal re-save), the cache is what keeps that from multiplying.
      // Promise.all preserves the group's original order in its results
      // regardless of which upload finishes first, so photoUrls[0] is
      // still reliably the group's first/front photo.
      const uploadOutcomes = await Promise.all(
        group.map(async (photoIdx) => {
          const cachedUrl = uploadedPhotoUrls.current[photoIdx] ?? (await waitForPhotoUrl(photoIdx, 60_000));
          if (cachedUrl) return cachedUrl;
          const p = photos[photoIdx];
          if (!p?.previewUrl) return null;
          try {
            const url = await uploadThumbnail(uploadSource(p), { key: photoKey(batchKey.current, photoIdx) });
            uploadedPhotoUrls.current[photoIdx] = url;
            return url;
          } catch (err) {
            console.error("Photo upload failed:", (err as Error).message);
            return undefined; // distinguish "no photo at this slot" from "upload failed"
          }
        })
      );
      const photoUrls = uploadOutcomes.filter((u): u is string => typeof u === "string");
      const failedCount = uploadOutcomes.filter((u) => u === undefined).length;
      if (failedCount > 0) {
        setPhotoUploadWarnings((prev) => ({
          ...prev,
          [index]: `Saved, but ${failedCount} photo${failedCount > 1 ? "s" : ""} failed to upload.`,
        }));
      } else {
        setPhotoUploadWarnings((prev) => {
          const next = { ...prev };
          delete next[index];
          return next;
        });
      }
      const thumbnailUrl = photoUrls[0] ?? null;
      // Originals of auto-fixed photos (uploaded once, cached like the others).
      const photoOriginals: Record<string, string> = {};
      await Promise.all(group.map(async (photoIdx, k) => {
        const orig = photos[photoIdx]?.original;
        const origBlob = photos[photoIdx]?.originalBlob;
        const fixedUrl = uploadOutcomes[k];
        const sent = uploadedOriginalUrls.current[photoIdx];
        if ((!orig && !origBlob && !sent) || typeof fixedUrl !== "string") return;
        try {
          const url = sent ?? (await uploadThumbnail(origBlob ?? (await fromBlobUrl(orig!)), { key: `${photoKey(batchKey.current, photoIdx)}-orig` }));
          uploadedOriginalUrls.current[photoIdx] = url;
          photoOriginals[fixedUrl] = url;
        } catch {
          // the fixed photo is saved either way; only "Use original" is missing for it
        }
      }));
      const coverHash = photos[group[0]]?.hash ?? null;

      const payload = {
        title: result.suggestedTitle,
        brand: result.brand,
        color: result.color,
        size: result.size,
        condition: result.condition,
        flaws: result.flaws,
        customSku: customSkus[index] || undefined,
        ...(customSkus[index] && skuLiveOkRef.current[index] === customSkus[index] ? { skuLiveOk: customSkus[index] } : {}),
        ...(priceOk ? { suggestedPrice: priceCheck.price } : {}),
        ...(priceCheck.ok ? { bestOfferFloor: priceCheck.floor } : {}),
        // The suggestion before any edit (measures how often prices get changed).
        ...(suggestion.suggestedPrice > 0 ? { aiPrice: suggestion.suggestedPrice } : {}),
        // "estimate" = the placeholder before the real price arrived; the
        // draft's AI price is replaced once a real one comes (PATCH route).
        aiPriceSource: (suggestion as AutopilotPrice).priceSource ?? (hasRealPricing ? "comps" : "estimate"),
        costBasis: costs[index] ? Number(costs[index]) : null,
        authenticityChecked: !!result.authenticityChecked,
        avgSold: hasRealPricing ? suggestion.avgSold : null,
        activeRangeLow: hasRealPricing ? suggestion.activeRangeLow : null,
        activeRangeHigh: hasRealPricing ? suggestion.activeRangeHigh : null,
        sellOdds: hasRealPricing ? suggestion.sellOdds : null,
        ...(photoUrls.length > 0 ? { thumbnailUrl, photoUrls } : {}),
        ...(Object.keys(photoOriginals).length ? { photoOriginals } : {}),
        ...(coverHash && /^[0-9a-f]{16}$/.test(coverHash) ? { photoHash: coverHash } : {}),
        itemType: result.itemType ?? null,
        style: result.style ?? null,
        material: result.material ?? null,
        sleeveLength: result.sleeveLength ?? null,
        neckline: result.neckline ?? null,
        fit: result.fit ?? null,
        pattern: result.pattern ?? null,
        description: (() => {
          const measLine = formatMeasurements(result);
          if (measLine && result.description) return `${measLine}\n\n${result.description}`;
          if (measLine) return measLine;
          return result.description ?? null;
        })(),
        vintage: result.vintage ?? null,
        theme: result.theme ?? null,
        character: result.character ?? null,
        characterFamily: result.characterFamily ?? null,
        yearManufactured: result.yearManufactured ?? null,
        season: result.season ?? null,
        ...(storedSpecificsFrom(result, { mixedOk: !!result.mixedOk }) ? { itemSpecifics: storedSpecificsFrom(result, { mixedOk: !!result.mixedOk }) } : {}),
        storeCategoryId: storeCategoryChoice[index]?.id ?? null,
        storeCategoryName: storeCategoryChoice[index]?.path ?? null,
        isHeavy: false,
        shippingMode: defaultShippingMode,
        shippingCost: null,
        // Typed package, plus the preset for the detected type in the empty fields (null = auto estimate).
        packageOverride: packageOverrideFor(result, shippingPresets),
      };

      let id: string = existingId ?? "";
      delete skuNotSaved.current[index];
      // A SKU already used by another item (two cards read as the same
      // number) used to stop the save for good ("3 not saved yet"). Save
      // without it instead, and say so on the card.
      const skuSafe = async <T,>(send: (body: typeof payload) => Promise<T>): Promise<T> => {
        try {
          return await send(payload);
        } catch (e) {
          const sku = payload.customSku;
          // apiFetch turns a 409 into a friendly line; the server's own words are in .data.error.
          const said = `${(e as Error).message ?? ""} ${(e as { data?: { error?: unknown } }).data?.error ?? ""}`;
          // The server's wording changed on Dec 15 ("SKU 1817 is on another draft…"),
          // which silently broke this fallback (Dec 20): match both.
          if (!sku || !(SKU_CLASH_TEXT.test(said) || (e as { data?: { skuHolder?: unknown } }).data?.skuHolder)) throw e;
          const res = await send({ ...payload, customSku: undefined });
          // The seller said yes to this number: never drop it again (Dec 30).
          if (payload.skuLiveOk === sku) { skuNotSaved.current[index] = true; return res; }
          setCustomSkus((prev) => (prev[index] === sku ? { ...prev, [index]: "" } : prev));
          setSkuNotes((prev) => ({ ...prev, [index]: `SKU ${sku} is already on another item (its card was probably misread), so this one was saved without a SKU. Type the right SKU.` }));
          return res;
        }
      };
      let update = !!id;
      if (!id) {
        const data = await skuSafe((body) => apiFetch<{ draft?: { id?: string; updated_at?: string }; alreadySaved?: boolean }>("/api/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, saveId: draftSaveId(photos, group) }),
        }));
        id = data.draft?.id ?? "";
        if (data.draft?.updated_at) draftUpdatedAt.current[index] = data.draft.updated_at;
        // An earlier save got through but its answer was lost: bring that draft up to date.
        update = !!id && data.alreadySaved === true;
      }
      if (update) {
        const data = await skuSafe((body) => apiFetch<{ draft?: { updated_at?: string }; alreadyListed?: boolean; url?: string }>(`/api/drafts/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, expectedUpdatedAt: draftUpdatedAt.current[index], onlyIfDraft: true }),
        }));
        if (data.alreadyListed) {
          // It went live (another screen, a lost response, the eBay app):
          // show it as Listed instead of saving a stale copy over it.
          markListed(index, id, data.url ?? null, false);
          if (!silent) setSaveStatus((prev) => ({ ...prev, [index]: "saved" }));
          return id;
        }
        if (data.draft?.updated_at) draftUpdatedAt.current[index] = data.draft.updated_at;
      }

      if (!id) throw new Error("Failed to save draft");
      draftIdRef.current[index] = id;
      setSaveErrors((prev) => {
        const next = { ...prev };
        delete next[index];
        return next;
      });
      setDraftIds((prev) => ({ ...prev, [index]: id }));
      setSaveStatus((prev) => {
        // Never downgrade an explicit confirmation: if the seller has
        // already hit "Save draft" (or "List on eBay") by the time a
        // silent auto-save from an earlier moment resolves, leave the
        // confirmed "saved" status alone instead of reverting it to "auto".
        if (!silent) return { ...prev, [index]: "saved" };
        return prev[index] === "saved" ? prev : { ...prev, [index]: "auto" };
      });
      if (!silent) recordReviewDone(index, "saved");
      return id;
    } catch (err) {
      saveFailure.current[index] = (err as Error).message || "Failed to save draft";
      setSaveErrors((prev) => ({ ...prev, [index]: (err as Error).message || "Failed to save draft" }));
      setSaveStatus((prev) => {
        if (silent && prev[index] === "saved") return prev;
        return { ...prev, [index]: "error" };
      });
      return null;
    }
  }

  // Required eBay fields still empty on a card (older analysis, or a rule
  // added later): fill them from the card's own facts, no AI (Dec 12).
  useEffect(() => {
    const fixes: Record<number, AiResult> = {};
    results.forEach((r, i) => {
      if (!r || listedRef.current[i] || removedRef.current[i]) return;
      // A lost reply on a Redo left "No connection" on top of a good answer:
      // the answer stands, so drop the stale error.
      if (r.error && r.suggestedTitle && r.aspectDefs?.length && STALE_NET_ERROR.test(r.error)) {
        const { error: _gone, ...rest } = r;
        void _gone;
        fixes[i] = completeRequired(rest as AiResult) ?? (rest as AiResult);
        return;
      }
      const done = completeRequired(r);
      if (done) fixes[i] = done;
    });
    const idx = Object.keys(fixes).map(Number);
    if (!idx.length) return;
    for (const i of idx) carryFix(i, results[i], fixes[i]);
    setResults((prev) => prev.map((r, i) => (fixes[i] && prev[i] === results[i] ? fixes[i] : r)));
    for (const i of idx) if (draftIdRef.current[i]) queueEditSync(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- queueEditSync only touches refs
  }, [results]);

  // Auto-save each item the moment its AI analysis finishes, instead of
  // only ever persisting on an explicit "Save draft"/"Save all"/"List on
  // eBay" click. A batch upload can be a dozen-plus items each waiting on
  // a slow AI call — if the seller gets distracted, hits "Home", or their
  // connection drops before they've reviewed anything, everything the AI
  // already produced (and every photo) used to exist only in this page's
  // React state and vanish with it. autoSavedForIndex tracks which items
  // this effect has already persisted so it fires exactly once per item —
  // `results` changes again shortly after (pricing lookups patch each
  // entry in place), and that shouldn't trigger a second, redundant save.
  // handleSaveDraft's `silent: true` here is what keeps this invisible:
  // no "saving" spinner, and — critically — it does NOT set saveStatus to
  // "saved", so the disabled={} locks on every field below (keyed off
  // saveStatus === "saved", not off draftIds) stay off until the seller
  // actually reviews and explicitly saves. This only ever creates/updates
  // the draft row; it never lists anything on eBay.
  useEffect(() => {
    results.forEach((r, i) => {
      if (r.pending || r.error || listedRef.current[i] || removedRef.current[i]) return;
      if (autoSavedForIndex.current.has(i) || autoSavingForIndex.current.has(i)) return;
      autoSavingForIndex.current.add(i);
      void handleSaveDraft(i, { silent: true }).then((draftId) => {
        autoSavingForIndex.current.delete(i);
        if (draftId) {
          autoSavedForIndex.current.add(i);
          delete autoSaveTries.current[i];
        } else {
          // Try again a few times, slower each time; after that the item
          // shows its save error and waits for Retry (no endless loop).
          const n = (autoSaveTries.current[i] ?? 0) + 1;
          autoSaveTries.current[i] = n;
          if (n >= SAVE_RETRY_LIMIT) return;
          window.setTimeout(() => {
            if (!autoSavedForIndex.current.has(i)) {
              setResults((current) => [...current]);
            }
          }, 3000 * n);
        }
      });
    });
    // Deliberately keyed only on `results`: handleSaveDraft reads
    // groups/heavyItems/customPrices/customSkus/draftIds via this render's
    // own closure, which is exactly the freshly-analyzed data we want
    // saved, not a snapshot frozen at some earlier dependency list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results]);

  // One place that turns an item into "Listed": collapses its card, keeps it
  // out of every later save, drops it from the device's saved draft copies
  // and refreshes Home / Inventory.
  function markListed(index: number, draftId: string, url: string | null, listedHere = true) {
    if (listedHere && !listedRef.current[index]) recordReviewDone(index, "listed");
    listedRef.current[index] = true;
    setListStatus((prev) => ({ ...prev, [index]: "listed" }));
    if (url) setListedUrls((prev) => ({ ...prev, [index]: url }));
    setSelected((prev) => { if (!prev[index]) return prev; const n = { ...prev }; delete n[index]; return n; });
    afterListedOnEbay([draftId]);
  }

  // prepareOnly: run the readiness checks + save the draft and return its
  // id, without publishing (used by the background "List all").
  async function handleListOnEbay(index: number, batchJobId?: string): Promise<boolean>;
  async function handleListOnEbay(index: number, batchJobId: string | undefined, prepareOnly: true): Promise<string | false>;
  async function handleListOnEbay(index: number, batchJobId?: string, prepareOnly = false): Promise<boolean | string> {
    // Listed by hand (or List all) while an auto-list waits: that job goes (Dec 4 hardening).
    if (autoListServer.current[index]) {
      dropServerAutoList(index);
      setAutoListAt((prev) => (index in prev ? (() => { const n = { ...prev }; delete n[index]; return n; })() : prev));
    }
    const tried = draftIds[index] ?? draftIdRef.current[index];
    if (tried) getPublishQueue().forgetFailed(tried);
    // Only a strong match (same / very similar photo, near-identical title) stops List; weaker ones just warn on the card.
    if (dupMatches[index]?.some((m) => m.score >= STRONG_DUPLICATE) && !dupDismissed[index]) {
      setListStatus((prev) => ({ ...prev, [index]: "error" }));
      setListErrors((prev) => ({ ...prev, [index]: `Possible duplicate. ${duplicateMessage(dupMatches[index][0])} Tap “List anyway” if it's a different item.` }));
      return false;
    }
    if (photoUploadWarnings[index]) {
      setListStatus((prev) => ({ ...prev, [index]: "error" }));
      setListErrors((prev) => ({
        ...prev,
        [index]: "Some photos have not uploaded yet. Retry saving until all photos finish uploading before listing.",
      }));
      return false;
    }
    const result = results[index];
    const group = groups[index] ?? [];
    const priceCheck = priceCheckFor(index);
    const readiness = getListingReadiness({
      photoCount: group.length,
      title: result.suggestedTitle,
      price: priceCheck.price,
      bestOfferFloor: floorTextFor(index),
      condition: result.condition,
      shippingMode: defaultShippingMode,
      missingRequiredSpecifics: result.missingRequired,
      categoryNeedsReview: result.categoryNeedsReview,
      categoryIssues: result.issues,
      invalidSpecifics: result.invalidSpecifics,
      storeCategoryIssue: storeCategoryConflict({ title: result.suggestedTitle, itemType: result.itemType }, storeCategoryChoice[index]),
      brand: result.brand ?? null, description: result.description ?? null, subject: result.character ?? null, authenticityChecked: !!result.authenticityChecked,
      mixedPhotos: mixedFor(index),
    });
    if (!readiness.ready) {
      setListStatus((prev) => ({ ...prev, [index]: "error" }));
      setListErrors((prev) => ({ ...prev, [index]: `Before listing: ${readiness.blockers.join(" • ")}` }));
      setListFieldErrors((prev) => ({ ...prev, [index]: [...(result.invalidSpecifics ?? []).map((x) => x.name.toLowerCase()), ...(result.missingRequired ?? []).map((x) => x.toLowerCase())] }));
      return false;
    }
    // The SKU on the listing must be the item's own (its card), never a
    // number made up at publish (Sel's 1792 jacket went up as 13337).
    if (skuCardsOn && skuRequired(speed.skuCardMode, Object.keys(skuCardInfo).length > 0) && !(customSkus[index] ?? "").trim()) {
      setListStatus((prev) => ({ ...prev, [index]: "error" }));
      setListErrors((prev) => ({ ...prev, [index]: NO_SKU_MESSAGE }));
      setExpandedCards((prev) => ({ ...prev, [index]: true }));
      return false;
    }
    // Sel: a SKU already on another live eBay listing asks first.
    if ((customSkus[index] ?? "").trim() && !(await askSkuLive(index, customSkus[index]))) {
      setListStatus((prev) => ({ ...prev, [index]: "error" }));
      return false;
    }
    setListFieldErrors((prev) => ({ ...prev, [index]: [] }));
    setListStatus((prev) => ({ ...prev, [index]: "saving" }));
    delete saveFailure.current[index];
    const id = await handleSaveDraft(index);
    if (!id) {
      setListStatus((prev) => ({ ...prev, [index]: "error" }));
      setListErrors((prev) => ({ ...prev, [index]: `Couldn't save it first. ${saveFailure.current[index] ?? "Try again."}` }));
      setSaveStatus((prev) => ({ ...prev, [index]: statusAfterListFailure(prev[index]) ?? "error" }));
      return false;
    }
    if (prepareOnly) return id;

    // Best-effort durable tracking for this one item within the current
    // batch run (see supabase-migrations/022_batch_jobs.sql) -- only
    // created when this call came from handleListAllOnEbay/
    // handleRetryFailedListings (they pass batchJobId); a single-row
    // "List" click isn't part of a tracked batch. Never lets a failure
    // here block or fail the actual eBay publish below -- if this write
    // fails, the listing attempt still proceeds exactly as it would
    // without it.
    let batchJobItemId: string | null = null;
    if (batchJobId) {
      try {
        const itemData = await apiFetch<{ id?: string }>(`/api/batch-jobs/${batchJobId}/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draftId: id }),
        });
        batchJobItemId = itemData.id ?? null;
      } catch {
        // Tracking only -- proceed untracked rather than block listing.
      }
    }

    setListStatus((prev) => ({ ...prev, [index]: "listing" }));
    try {
      const data = await apiFetch<{ connect?: boolean; reconnect?: boolean; error?: string; missingRequiredAspects?: string[]; storeCategoryWarning?: string; url?: string | null }>("/api/ebay/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftId: id, shippingMode: defaultShippingMode, ...(customSkus[index] && skuLiveOkRef.current[index] === customSkus[index] ? { confirmSkuDuplicate: true, customSku: customSkus[index] } : {}) }),
      });
      if (data.connect) { setNeedsEbayConnect(true); throw new Error(data.error ?? "Listing failed"); }
      if (data.reconnect) { setNeedsEbayReconnect(true); throw new Error(data.error ?? "Listing failed"); }
      if (data.error) throw new Error(data.error);
      markListed(index, id, data.url ?? null);
      const missingRequiredAspects = data.missingRequiredAspects ?? [];
      if (missingRequiredAspects.length > 0) {
        setListMissingAspects((prev) => ({
          ...prev,
          [index]: [...missingRequiredAspects],
        }));
      }
      if (data.storeCategoryWarning) {
        setListStoreCategoryWarnings((prev) => ({ ...prev, [index]: data.storeCategoryWarning as string }));
      }
      if (batchJobId && batchJobItemId) {
        void apiFetch(`/api/batch-jobs/${batchJobId}/items/${batchJobItemId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "success" }),
        }).catch(() => {});
      }
      return true;
    } catch (err) {
      setListStatus((prev) => ({ ...prev, [index]: "error" }));
      setListErrors((prev) => ({ ...prev, [index]: (err as Error).message }));
      // Keep the card editable so the field eBay named can be fixed and
      // retried (it used to stay locked as "Saved"), and outline that field.
      setSaveStatus((prev) => ({ ...prev, [index]: statusAfterListFailure(prev[index]) ?? "auto" }));
      setListFieldErrors((prev) => ({ ...prev, [index]: problemAspectNames(parseEbayFieldErrors((err as Error).message)) }));
      if (batchJobId && batchJobItemId) {
        void apiFetch(`/api/batch-jobs/${batchJobId}/items/${batchJobItemId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "failed", error: (err as Error).message }),
        }).catch(() => {});
      }
      return false;
    }
  }

  // "Check with eBay": the same readiness checks + save as List, then eBay's
  // own VerifyAddFixedPriceItem (nothing is listed, no fees). Problems come
  // back per field (outlined in red on the card); the card stays editable.
  async function handleCheckWithEbay(index: number) {
    const result = results[index];
    const readiness = getListingReadiness({
      photoCount: (groups[index] ?? []).length,
      title: result.suggestedTitle,
      price: priceCheckFor(index).price,
      bestOfferFloor: floorTextFor(index),
      condition: result.condition,
      shippingMode: defaultShippingMode,
      missingRequiredSpecifics: result.missingRequired,
      categoryNeedsReview: result.categoryNeedsReview,
      categoryIssues: result.issues,
      invalidSpecifics: result.invalidSpecifics,
      storeCategoryIssue: storeCategoryConflict({ title: result.suggestedTitle, itemType: result.itemType }, storeCategoryChoice[index]),
      brand: result.brand ?? null, description: result.description ?? null, subject: result.character ?? null, authenticityChecked: !!result.authenticityChecked,
      mixedPhotos: mixedFor(index),
    });
    if (!readiness.ready) {
      setCheckStatus((prev) => ({ ...prev, [index]: { state: "error", message: `Fix first: ${readiness.blockers.join(" • ")}` } }));
      setListFieldErrors((prev) => ({ ...prev, [index]: [...(result.invalidSpecifics ?? []).map((x) => x.name.toLowerCase()), ...(result.missingRequired ?? []).map((x) => x.toLowerCase())] }));
      return;
    }
    setCheckStatus((prev) => ({ ...prev, [index]: { state: "checking" } }));
    const genAtStart = editGen.current[index] ?? 0;
    const id = await handleSaveDraft(index, { silent: true });
    if (!id) {
      setCheckStatus((prev) => ({ ...prev, [index]: { state: "error", message: "Couldn't save the draft first — try again." } }));
      return;
    }
    try {
      const data = await apiFetch<{ connect?: boolean; reconnect?: boolean; error?: string; verified?: boolean; feesTotal?: number | null; warnings?: string[] }>("/api/ebay/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftId: id, verifyOnly: true }),
      });
      if (data.connect) { setNeedsEbayConnect(true); throw new Error(data.error ?? "Connect eBay first"); }
      if (data.reconnect) { setNeedsEbayReconnect(true); throw new Error(data.error ?? "Reconnect eBay first"); }
      setListFieldErrors((prev) => ({ ...prev, [index]: [] }));
      const fees = typeof data.feesTotal === "number" && data.feesTotal > 0 ? ` Listing fees: $${data.feesTotal.toFixed(2)}.` : "";
      const warn = data.warnings?.length ? ` Note: ${data.warnings[0]}` : "";
      // Edited while eBay was checking: that answer was for the old version (and
      // the edit may not be saved yet), so it doesn't count -- check again.
      if ((editGen.current[index] ?? 0) !== genAtStart) {
        setCheckStatus((prev) => { const n = { ...prev }; delete n[index]; return n; });
        return;
      }
      setCheckStatus((prev) => ({ ...prev, [index]: { state: "ok", message: `eBay accepts this listing as it is.${fees}${warn}` } }));
    } catch (err) {
      const message = (err as Error).message;
      setCheckStatus((prev) => ({ ...prev, [index]: { state: "error", message: `eBay says: ${message}` } }));
      setListFieldErrors((prev) => ({ ...prev, [index]: problemAspectNames(parseEbayFieldErrors(message)) }));
    }
  }

  // "List all" = check + save every item here (fast), then hand them to the
  // app-wide background publish queue. Publishing carries on if Sel leaves
  // this page (progress in the tray on every screen); saved drafts mean
  // nothing is lost even if the app closes.
  // Ready = high confidence, nothing required missing, category fits, title
  // agrees with the specifics (src/lib/confidence.ts), re-checked on the
  // item as it is now (after any edits).
  // A ship weight far off its type (a tee at 5 lb 12 oz, Dec 12) holds the item for a look.
  const weightOffFor = (i: number): string | null => {
    const r = results[i];
    if (!r) return null;
    const preset = presetFor(r.itemType, r.suggestedTitle, shippingPresets);
    return weightLooksOff(fillFromPreset(r.packageOverride, preset).fields.weightOz, preset);
  };
  const isReadyItem = (i: number) => !!gateFor(i)?.check.ready;
  // The seller's own price (typed, "Price is right", or approved in the
  // review), not the one Listflow suggested or the server saved by itself.
  const sellerPriced = (i: number): boolean => {
    const draftId = draftIds[i] ?? draftIdRef.current[i];
    if (draftId && queueDecisions[draftId] === "approve") return true;
    return customPrices[i] !== undefined && customPrices[i] !== results[i]?.serverPrice;
  };
  function confirmPrice(i: number) {
    const text = priceTextFor(i);
    setResults((prev) => prev.map((r, j) => (j === i && r.serverPrice !== undefined ? { ...r, serverPrice: undefined } : r)));
    setCustomPrices((prev) => ({ ...prev, [i]: text }));
  }
  // Measuring (speed review, Dec 18): was each item "Ready to list" when its
  // AI answer first showed? Compared later with what the seller changed, to
  // learn when Ready can be trusted. Recorded once per item, never shown.
  useEffect(() => {
    results.forEach((r, i) => {
      // Wait for the price: until it's in, no item can be Ready.
      if (!r || r.pending || r.error || !r.pricing || i in readyAtStart.current) return;
      try { readyAtStart.current[i] = isReadyItem(i); } catch { /* measuring only */ }
    });
  });

  // One finish screen (Dec 7): the same swipe review as background batches,
  // over this batch's saved drafts. Approve / hold back, fix a price on the
  // card, then List — the same listing path as "List all".
  const [queueOpen, setQueueOpen] = useState(false);
  const [reviewOpened, setReviewOpened] = useState(false);
  // The seller is already working in the list: the review doesn't jump over it.
  const listInUse = useRef(false);
  useEffect(() => { if (step !== "results") listInUse.current = false; }, [step]);
  // Opening Review & list checks the phone copies first: iPhone can drop
  // them while the batch sits open (Dec 17: every picture "?"). Dead ones
  // switch to their server copy everywhere on the page.
  useEffect(() => {
    if (!queueOpen) return;
    let stop = false;
    void repairDeadPhotos(photosForRetry.current.map((p, i) => (p && !p.url && uploadedPhotoUrls.current[i] ? { ...p, url: uploadedPhotoUrls.current[i] } : p)).filter(Boolean) as SlotImage[]).then(({ fixes }) => {
      if (stop || !fixes.size) return;
      const byHashOrUrl = new Map<string, SlotImage>();
      for (const [from, to] of fixes) byHashOrUrl.set(from.previewUrl, to);
      setPhotos((cur) => cur.map((p) => byHashOrUrl.get(p.previewUrl) ?? p));
    });
    return () => { stop = true; };
  }, [queueOpen]);
  // "Fix other fields" from the queue opens the card here; this brings you back.
  const [backToReview, setBackToReview] = useState(false);
  // "Fix other fields" from the review: the item's full card opens over the
  // review on the same screen (Dec 18, Sel: no scrolling down the page).
  const [editSheet, setEditSheet] = useState<number | null>(null);
  // The review reopens on the item that was being fixed.
  const [reviewAt, setReviewAt] = useState<string | null>(null);
  function inEditSheet(i: number, card: ReactNode): ReactNode {
    if (editSheet !== i || !queueOpen) return card;
    return <Fragment key={`edit-sheet-${i}`}>{createPortal(
      <div className="fixed inset-0 flex flex-col" style={{ zIndex: Z.sheet - 1, background: "var(--bg-page)" }} role="dialog" aria-modal="true" aria-label="Item details" data-testid="edit-sheet">
        <div className="flex items-center justify-between gap-2 px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-3 max-w-xl w-full mx-auto">
          <p className="text-sm font-semibold">Item {i + 1} · all details</p>
          <button type="button" className="btn btn-primary text-sm min-h-[44px] px-4" onClick={() => setEditSheet(null)} data-testid="edit-sheet-done">Done</button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-[calc(24px+env(safe-area-inset-bottom))] max-w-xl w-full mx-auto">{card}</div>
      </div>,
      document.body,
    )}</Fragment>;
  }
  const [expandedCards, setExpandedCards] = useState<Record<number, boolean>>({});
  // Photos taken in the in-app camera, full quality, waiting to be saved to
  // the iPhone's Photos (iOS only lets a web app do that through the share
  // sheet, so it's one tap: "Save N Images").
  const [cameraOriginals, setCameraOriginals] = useState<File[]>([]);
  const [savingToPhotos, setSavingToPhotos] = useState(false);
  const canSaveToPhotos = typeof navigator !== "undefined" && typeof navigator.canShare === "function" && cameraOriginals.length > 0 && navigator.canShare({ files: cameraOriginals.slice(0, 1) });
  async function saveOriginalsToPhotos() {
    setSavingToPhotos(true);
    try {
      await navigator.share({ files: cameraOriginals });
      setCameraOriginals([]);
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError("Couldn't open the save sheet. Try again.");
    } finally {
      setSavingToPhotos(false);
    }
  }
  function queueIndexOf(draftId: string): number {
    const k = Object.keys(draftIdRef.current).find((key) => draftIdRef.current[Number(key)] === draftId);
    return k === undefined ? -1 : Number(k);
  }
  // Lot ideas from this batch's saved, unlisted items (same rules as Drafts).
  function batchLotIdeas(): LotIdeaView[] {
    if (step !== "results" || speed.lotUnder <= 0) return [];
    const items = results.flatMap((r, i) => {
      const draftId = draftIds[i] ?? draftIdRef.current[i];
      if (!draftId || !r || r.error || r.pending || lotOf[i] || removedRef.current[i] || listStatus[i] === "listed" || listStatus[i] === "listing") return [];
      const g = groups[i] ?? [];
      return [{
        id: draftId, index: i, title: r.suggestedTitle || `Item ${i + 1}`, price: parseMoneyText(priceTextFor(i)),
        itemType: r.itemType ?? null, size: r.size ?? null, sku: customSkus[i] || null,
        thumbnail: g.map((idx) => photos[idx]?.thumbUrl ?? photos[idx]?.previewUrl).find(Boolean) ?? null,
      }];
    });
    return suggestLots(items, speed.lotUnder).map((grp) => ({
      key: grp.map((x) => x.id).join(","),
      label: `${grp.length} ${grp[0].itemType ?? "items"}, size ${grp[0].size}`,
      items: grp.map(({ id, title, price, thumbnail, sku }) => ({ id, title, price, thumbnail, sku })),
    }));
  }
  // Items in a lot idea the seller hasn't answered yet: auto-list waits for them.
  function lotHeldNow(): Set<number> {
    const ids = new Set(batchLotIdeas().filter((x) => !isLotIdeaDismissed(x.key)).flatMap((x) => x.items.map((it) => it.id)));
    return new Set(results.map((_, i) => i).filter((i) => ids.has(draftIds[i] ?? draftIdRef.current[i] ?? "")));
  }
  function onLotMade(lot: { id: string; title: string }, pieceIds: string[]) {
    const idx = results.map((_, i) => i).filter((i) => pieceIds.includes(draftIds[i] ?? draftIdRef.current[i] ?? ""));
    for (const i of idx) { removedRef.current[i] = true; autoUndone.current.add(i); }
    setLotOf((prev) => ({ ...prev, ...Object.fromEntries(idx.map((i) => [i, lot])) }));
    setAutoListAt((prev) => { const n = { ...prev }; for (const i of idx) delete n[i]; return n; });
  }

  /** Photo idx as proof on the review card (tag, SKU photo), with its backups. */
  function proofPhotoOf(idx: number | undefined): ProofPhoto | null {
    const p = idx === undefined ? undefined : photos[idx];
    if (idx === undefined || !p) return null;
    const urls = [p.previewUrl, p.url ?? uploadedPhotoUrls.current[idx], p.thumbUrl].filter((u): u is string => !!u);
    return urls.length ? { src: urls[0], alts: urls.slice(1) } : null;
  }

  /** The number this item should have: its SKU photo's place in the run, what the photo reads, or its neighbours. */
  function skuSuggestFor(i: number): string | null {
    if (skuForItem(i)) return null;
    skuOffers.v ??= suggestSkus(groups.map((_, k) => skuForItem(k)), groups.map((_, k) => skuPhotoSays(k)));
    return skuOffers.v[i] ?? null;
  }
  // All items' offers at once (never one number for two items), once per render.
  const skuOffers: { v: Array<string | null> | null } = { v: null };
  function skuPhotoSays(i: number): { expected: string | null; read: string | null } {
    const card = cardPhotoOf(groups[i], cardPosRef.current, skuCardInfo);
    const info = card !== undefined ? skuCardInfo[card] : undefined;
    return { expected: info?.expected ?? null, read: info?.read && /^[A-Za-z0-9]{1,50}$/.test(info.read) ? info.read : null };
  }
  /** One-tap answers for what holds item i (quick-questions.ts). */
  function quickFor(i: number, reasons: string[]): QuickResult {
    const r = results[i];
    const read = skuPhotoSays(i).read;
    return quickQuestions({
      reasons: reasons.flatMap((x) => (x === "Looks like something you already have" && dupMatches[i]?.length ? [duplicateMessage(dupMatches[i][0])] : [x])),
      price: parseMoneyText(priceTextFor(i)), soldSearch: r?.rare?.search, size: r?.size || r?.itemSpecifics?.Size?.[0] || null, sizeOptions: sizeChoices(r?.aspectDefs),
      skuSuggest: skuSuggestFor(i), skuRead: read && !results.some((_, j) => skuForItem(j) === read || (j !== i && skuSuggestFor(j) === read)) ? read : null,
    });
  }
  /** The tag says "Youth M": category, Department, size and title move together. */
  async function makeKidsAt(i: number): Promise<string | null> {
    const r = results[i];
    const kids = kidsTag(r as unknown as Record<string, unknown>);
    if (!r || !kids) return "This item isn't in the batch any more.";
    const size = plainKidsSize(r.itemSpecifics?.Size?.[0] || r.size || "");
    const d = await apiFetch<Pick<AiResult, "categoryId" | "categoryPath" | "itemSpecifics" | "missingRequired" | "aspectDefs" | "issues"> & { error?: string }>("/api/ebay/specifics-refill", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kids: kids.department, title: r.suggestedTitle, itemType: r.itemType, brand: r.brand, aspects: { ...r.itemSpecifics, ...(size ? { Size: [size] } : {}) } }),
      timeoutMs: 30_000,
    });
    if (d.error || !d.categoryId) return d.error || "Couldn't change it. Try again.";
    const aspects = d.itemSpecifics ?? {};
    setListFieldErrors((prev) => ({ ...prev, [i]: [] }));
    setResults((prev) => prev.map((x, j) => (j === i ? {
      ...x, categoryId: d.categoryId, categoryPath: d.categoryPath, categoryNeedsReview: false, department: kids.department, size: aspects.Size?.[0] || size,
      itemSpecifics: aspects, aspectDefs: d.aspectDefs, missingRequired: d.missingRequired, invalidSpecifics: invalidAfter(aspects, d.aspectDefs ?? []),
      issues: [...new Set([...(x.issues ?? []), ...(d.issues ?? [])])], suggestedTitle: kidsTitle(x.suggestedTitle, kids),
    } : x)));
    markEdited(i);
    return null;
  }
  async function answerQuick(i: number, key: QuickKey, value: string): Promise<string | null> {
    if (!results[i]) return "This item isn't in the batch any more.";
    if (key === "size") return saveFactsAt(i, { size: value });
    if (key === "sku") return saveSkuAt(i, value);
    if (key === "kids" && value === "kids") return makeKidsAt(i);
    if (key === "duplicate") { setDupDismissed((p) => ({ ...p, [i]: true })); return null; }
    if (key === "price") {
      // The seller's own price from here on, even when it's the one already shown.
      setResults((prev) => prev.map((x, j) => (j === i && x.serverPrice !== undefined ? { ...x, serverPrice: undefined } : x)));
      setCustomPrices((prev) => ({ ...prev, [i]: value }));
    } else {
      setResults((prev) => prev.map((x, j) => (j === i ? { ...x, ...(key === "genuine" ? { authenticityChecked: true } : key === "kids" ? { kidsOk: true } : { mixedOk: true }) } : x)));
    }
    markEdited(i);
    return null;
  }
  async function saveSkuAt(i: number, sku: string): Promise<string | null> {
    if (sku && results.some((_, j) => j !== i && skuForItem(j) === sku)) return `SKU ${sku} is already on another item in this batch.`;
    if (sku) {
      const ans = await confirmSkuIfLive(sku, draftIds[i] ?? draftIdRef.current[i] ?? null);
      if (ans === "change") return `SKU ${sku} is on another live listing. Type the right one.`;
      if (ans === "accepted") skuLiveOkRef.current[i] = sku;
    }
    touchField(i, "sku");
    setCustomSkus((prev) => ({ ...prev, [i]: sku }));
    markEdited(i);
    return null;
  }
  /** Why item i didn't list (or can't yet, though approved), with its fixes. */
  function problemFor(i: number): ListingProblem | null {
    const r = results[i];
    const failed = listStatus[i] === "error";
    const draftId = draftIds[i] ?? draftIdRef.current[i];
    if (!r || r.pending || r.error || (!failed && !(draftId && queueDecisions[draftId] === "approve"))) return null;
    const g = gateFor(i);
    const defs = strictDefs(r.aspectDefs ?? []);
    const defOf = (a: string) => defs.find((d) => d.name.toLowerCase() === a.toLowerCase());
    const sku = skuForItem(i) ?? null;
    return listingProblem({
      failed, error: listErrors[i] ?? null, sku,
      requireSku: skuCardsOn && skuRequired(speed.skuCardMode, Object.keys(skuCardInfo).length > 0),
      skuOk: !!sku && skuLiveOkRef.current[i] === sku,
      fields: aspectProblems(r.itemSpecifics ?? {}, defs),
      currentValue: (a) => { const k = Object.keys(r.itemSpecifics ?? {}).find((x) => x.toLowerCase() === a.toLowerCase()); return k ? r.itemSpecifics![k] : []; },
      optionsFor: (a) => { const d = defOf(a); return { options: d?.values ?? [], strict: !!d && !d.valuesTruncated && effectiveMode(d) === "SELECTION_ONLY" }; },
      photosFailed: !!photoUploadWarnings[i],
      duplicate: dupMatches[i]?.some((m) => m.score >= STRONG_DUPLICATE) && !dupDismissed[i] ? duplicateMessage(dupMatches[i][0]) : null,
      mixed: mixedFor(i),
      needsConnect: (needsEbayConnect || needsEbayReconnect) && /connect|expired|token|scope/i.test(listErrors[i] ?? ""),
      blockers: g?.readiness.blockers ?? [],
    });
  }
  // "List it now" on the review card. Runs after the fix it follows is on
  // screen, so it lists what the seller sees.
  const [listWanted, setListWanted] = useState<number | null>(null);
  useEffect(() => {
    if (listWanted === null) return;
    const i = listWanted;
    queueMicrotask(() => setListWanted(null));
    listInTurn(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per tap, with this render's state
  }, [listWanted]);
  async function saveFactsFor(draftId: string, patch: QuickFacts): Promise<string | null> {
    return saveFactsAt(queueIndexOf(draftId), patch);
  }
  async function saveFactsAt(i: number, patch: QuickFacts): Promise<string | null> {
    const r = results[i];
    if (i < 0 || !r) return "This item isn't in the batch any more.";
    const fix = (x: AiResult) => applyQuickFacts({ brand: x.brand, size: x.size, condition: x.condition, title: x.suggestedTitle, aspects: x.itemSpecifics ?? {} }, patch, x.aspectDefs);
    const check = fix(r);
    if ("error" in check) return check.error;
    // Worked out again on the newest copy: a title typed a moment ago
    // may have been saved after this screen was drawn.
    setResults((prev) => prev.map((x, j) => {
      if (j !== i) return x;
      const next = fix(x);
      if ("error" in next) return x;
      return {
        ...x, brand: next.brand, size: next.size, condition: next.condition as Condition, suggestedTitle: next.title,
        ...(patch.size?.trim() ? { sizeChecked: true } : {}),
        ...(next.vintage !== undefined ? { vintage: next.vintage, yearManufactured: next.yearManufactured } : {}),
        ...(x.itemSpecifics || x.aspectDefs?.length ? { itemSpecifics: next.aspects } : {}),
        ...(x.aspectDefs?.length ? { missingRequired: next.missingRequired, invalidSpecifics: invalidAfter(next.aspects, x.aspectDefs) } : {}),
      };
    }));
    markEdited(i);
    return null;
  }
  /** One eBay field from the problem box. Brand and size move the title too. */
  async function fixField(draftId: string, aspect: string, value: string): Promise<string | null> {
    const i = queueIndexOf(draftId);
    if (i < 0 || !results[i]) return "This item isn't in the batch any more.";
    if (/^size$/i.test(aspect)) return saveFactsFor(draftId, { size: value });
    if (/^brand$/i.test(aspect)) return saveFactsFor(draftId, { brand: value });
    setResults((prev) => prev.map((x, j) => {
      if (j !== i) return x;
      const had = Object.keys(x.itemSpecifics ?? {}).find((k) => k.toLowerCase() === aspect.toLowerCase()) ?? aspect;
      const aspects = { ...x.itemSpecifics, [had]: [value] };
      const defs = x.aspectDefs ?? [];
      return { ...x, itemSpecifics: aspects, ...(defs.length ? { missingRequired: aspectProblems(aspects, defs).filter((p) => p.kind === "missing").map((p) => p.aspect), invalidSpecifics: invalidAfter(aspects, defs) } : {}) };
    }));
    markEdited(i);
    return null;
  }
  async function problemAction(draftId: string, kind: "photos" | "duplicate" | "mixed"): Promise<string | null> {
    const i = queueIndexOf(draftId);
    if (i < 0) return "This item isn't in the batch any more.";
    if (kind === "duplicate") { setDupDismissed((p) => ({ ...p, [i]: true })); return null; }
    if (kind === "mixed") { setResults((prev) => prev.map((x, j) => (j === i ? { ...x, mixedOk: true } : x))); markEdited(i); return null; }
    delete saveFailure.current[i];
    return (await handleSaveDraft(i)) ? null : saveFailure.current[i] ?? "Couldn't save it. Try again.";
  }

  function reviewItemsNow(): ReviewItem[] {
    const out: ReviewItem[] = [];
    results.forEach((r, i) => {
      const draftId = draftIds[i] ?? draftIdRef.current[i];
      if (!draftId || r.error || r.pending || listStatus[i] === "listed" || listStatus[i] === "listing" || removedRef.current[i] || lotOf[i]) return;
      const group = groups[i] ?? [];
      const shown = group.filter((idx) => photos[idx]?.thumbUrl || photos[idx]?.previewUrl);
      const g = gateFor(i);
      const reasons = g ? [...new Set([...g.check.reasons.map((x) => x.message), ...g.confidence.reasons.filter((x) => x.points >= 15).map((x) => x.message)])] : [];
      out.push({
        draftId,
        title: r.suggestedTitle || `Item ${i + 1}`,
        thumbnail: group.map((idx) => photos[idx]?.previewUrl).find(Boolean) ?? null,
        // A phone copy that won't load (iPhone dead Blob, Dec 17 "?" strip)
        // falls back to the full phone copy, then the server copy.
        thumbnailAlts: group.filter((idx) => photos[idx]?.previewUrl).slice(0, 1).map((idx) => photos[idx]?.url ?? uploadedPhotoUrls.current[idx]).filter((u): u is string => !!u),
        photos: shown.map((idx) => photos[idx]?.thumbUrl ?? photos[idx]?.previewUrl) as string[],
        fullPhotos: shown.map((idx) => photos[idx]?.previewUrl ?? photos[idx]?.url ?? uploadedPhotoUrls.current[idx] ?? photos[idx]?.thumbUrl) as string[],
        photoAlts: shown.map((idx) => [photos[idx]?.previewUrl, photos[idx]?.url ?? uploadedPhotoUrls.current[idx]].filter((u): u is string => !!u)),
        size: r.size || null,
        condition: r.condition || null,
        brand: r.brand || null,
        sizeOptions: sizeChoices(r.aspectDefs),
        eraHint: eraHintOf(r),
        tagPhoto: proofPhotoOf(r.tagPhotoId !== undefined && group.includes(r.tagPhotoId) ? r.tagPhotoId : undefined),
        skuPhoto: proofPhotoOf(cardPhotoOf(group, cardPosRef.current, skuCardInfo)),
        flaws: r.flaws || null,
        measurements: formatMeasurements(r) || null,
        sku: skuForItem(i) ?? null,
        skuSuggest: skuSuggestFor(i),
        problem: problemFor(i),
        busy: listStatus[i] === "saving" ? "Listing it now…" : heldInOrder[i] ? `Lists by itself after SKU ${heldInOrder[i]}` : null,
        price: parseMoneyText(priceTextFor(i)),
        floor: parseMoneyText(floorTextFor(i)),
        ready: isReadyItem(i),
        floorTyped: customFloors[i] !== undefined,
        floorPercent: floorPercentFor(speed, r.itemType),
        cost: costs[i] ? parseMoneyText(costs[i]) : null,
        reasons, quick: quickFor(i, reasons),
      });
    });
    return out;
  }

  // Speed plan P1-7: the auto-list gate for item i, from what's on screen now.
  // One gate per item per render: the card, the counts, the review list and
  // auto-list all ask, and it was being worked out ~5 times per keystroke.
  const gateMemo = new Map<number, ReturnType<typeof computeGate>>();
  function gateFor(i: number) {
    if (!gateMemo.has(i)) gateMemo.set(i, computeGate(i));
    return gateMemo.get(i)!;
  }
  function computeGate(i: number) {
    const r = results[i];
    if (!r || r.pending || r.error) return null;
    const group = groups[i] ?? [];
    const sug = suggestionFor(i);
    const pc = priceCheckFor(i, sug);
    const readiness = getListingReadiness({
      photoCount: group.length, title: r.suggestedTitle, price: pc.price, bestOfferFloor: floorTextFor(i, sug), condition: r.condition,
      shippingMode: defaultShippingMode, missingRequiredSpecifics: r.missingRequired, categoryNeedsReview: r.categoryNeedsReview,
      categoryIssues: r.issues, invalidSpecifics: r.invalidSpecifics,
      storeCategoryIssue: storeCategoryConflict({ title: r.suggestedTitle, itemType: r.itemType }, storeCategoryChoice[i]),
      brand: r.brand ?? null, description: r.description ?? null, subject: r.character ?? null, authenticityChecked: !!r.authenticityChecked,
      mixedPhotos: mixedFor(i),
    });
    const ap = (r.pricing ?? {}) as AutopilotPrice;
    const confidence = withPriceCheck(currentConfidence(r, group.length), pc);
    const duplicate = (dupMatches[i]?.length ?? 0) > 0 && !dupDismissed[i];
    const kidsSize = kidsMismatch(r);
    const kidsOff = kidsSize ? kidsReason(kidsSize) : null;
    // "Could be rare" comes before eBay's usual prices: it says why they don't fit.
    const priceWarning = rareReason(r.rare, pc.price) ?? ap.priceWarning;
    return {
      check: readyCheck({
        kidsOff,
        confidence, blockers: readiness.blockers, priceOk: pc.ok, sellerPriced: sellerPriced(i), duplicate, weightOff: weightOffFor(i),
        hasSku: !!skuForItem(i), requireSku: skuCardsOn && skuRequired(speed.skuCardMode, Object.keys(skuCardInfo).length > 0),
        priceSource: r.pricing ? ap.priceSource : undefined, ownCount: ap.ownCount, houseCount: ap.houseCount, comparableActiveCount: ap.comparableActiveCount, priceWarning,
      }),
      readiness,
      confidence,
      gate: autoListGate({
        confidence, blockers: kidsOff ? [kidsOff, ...readiness.blockers] : readiness.blockers, priceOk: pc.ok, priceSource: r.pricing ? ap.priceSource : undefined, ownCount: ap.ownCount, houseCount: ap.houseCount,
        comparableActiveCount: ap.comparableActiveCount, priceWarning, duplicate,
        ebayCheck: checkStatus[i]?.state, hasSku: !!customSkus[i], requireSku: skuCardsOn,
        listedOrListing: listStatus[i] === "listed" || listStatus[i] === "listing" || listStatus[i] === "saving", undone: autoUndone.current.has(i),
      }),
    };
  }

  // Auto-list: confident items get eBay's own check, then a 10-minute
  // "Listing in 9:59 · Undo" wait, then list through the normal path (which
  // saves and re-checks everything again). Nothing happens unless it's on.
  useEffect(() => {
    if (!autoListOn || step !== "results") return;
    // eBay's check runs at most 2 at a time (it's a real eBay call).
    let checking = Object.values(checkStatus).filter((c) => c?.state === "checking").length;
    const held = lotHeldNow();
    const due: number[] = [];
    results.forEach((r, i) => {
      if (!r || r.pending || r.error || !r.pricing || i in autoListAt) return;
      if (lotOf[i] || held.has(i)) return; // in a lot / lot idea still open
      const g = gateFor(i)?.gate;
      if (!g) return;
      if (g.needsEbayCheck && checking < 2) { checking++; void handleCheckWithEbay(i); }
      else if (g.ok) due.push(i);
    });
    if (due.length) {
      const at = Date.now() + AUTO_LIST_DELAY_MS;
      queueMicrotask(() => setAutoListAt((prev) => { const n = { ...prev }; for (const i of due) if (!(i in n)) n[i] = at; return n; }));
      // Speed plan P2: with the server queue, the wait + listing happen on the
      // server, so it lists even if the phone locks. Undo cancels that job.
      if (bgAvailable === true) {
        for (const i of due) {
          const draftId = draftIds[i];
          if (!draftId || autoListServer.current[i]) continue;
          const batchId = crypto.randomUUID();
          autoListServer.current[i] = batchId;
          void publishReady(batchId, [draftId], { auto: true })
            .then(() => setServerPublish((prev) => trackServerPublish(prev, batchId, draftId, i)))
            .catch(() => { delete autoListServer.current[i]; });
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- gateFor reads this render's state
  }, [autoListOn, step, results, checkStatus, dupMatches, customSkus, customPrices, customFloors, listStatus, autoListAt, lotOf, lotDismissTick]);

  // Wake once when the next waiting item is due (Dec 2026: was a 1-second
  // tick that redrew this whole page; each countdown now ticks on its own).
  useEffect(() => {
    const ats = Object.values(autoListAt);
    if (!ats.length) return;
    const t = window.setTimeout(() => setNowTick(Date.now()), Math.max(0, Math.min(...ats) - Date.now()) + 25);
    return () => window.clearTimeout(t);
  }, [autoListAt, nowTick]);
  useEffect(() => {
    if (!nowTick) return;
    for (const [k, at] of Object.entries(autoListAt)) {
      const i = Number(k);
      if (at > nowTick) continue;
      queueMicrotask(() => setAutoListAt((prev) => { const n = { ...prev }; delete n[i]; return n; }));
      if (!autoListOn || autoUndone.current.has(i)) continue;
      if (autoListServer.current[i]) { setListStatus((prev) => ({ ...prev, [i]: "listing" })); continue; } // the server lists it
      if (gateFor(i)?.gate.ok) listInTurn(i);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on each tick
  }, [nowTick]);

  // ---- SKU order for single taps (Sel, Dec 16) ----
  // Done with, for the order: listed, scheduled, failed, gone or in a lot.
  function settledForOrder(j: number): boolean {
    const r = results[j];
    return !r || !!r.error || listStatus[j] === "listed" || listStatus[j] === "error" || !!scheduledFor[j] || !!removedRef.current[j] || !!lotOf[j];
  }
  function lowerOpenSku(i: number): string | null {
    const open = results.map((_, j) => j).filter((j) => j !== i && !settledForOrder(j)).map((j) => skuForItem(j) ?? null);
    return waitingFor(skuForItem(i), open);
  }
  function listInTurn(i: number) {
    const first = lowerOpenSku(i);
    if (!first) { void handleListOnEbay(i); return; }
    setHeldInOrder((prev) => ({ ...prev, [i]: first }));
  }
  function listNowAnyway(i: number) {
    setHeldInOrder((prev) => { const n = { ...prev }; delete n[i]; return n; });
    void handleListOnEbay(i);
  }
  // Release held items lowest SKU first, once nothing lower is still open.
  useEffect(() => {
    const keys = Object.keys(heldInOrder).map(Number);
    if (!keys.length) return;
    for (const i of inSkuOrder(keys, (k) => skuForItem(k))) {
      if (releasingInOrder.current.has(i)) continue;
      const busyOrGone = settledForOrder(i) || listStatus[i] === "saving" || listStatus[i] === "listing";
      const first = busyOrGone ? null : lowerOpenSku(i);
      if (first) {
        if (first !== heldInOrder[i]) queueMicrotask(() => setHeldInOrder((p) => (i in p ? { ...p, [i]: first } : p)));
        continue;
      }
      queueMicrotask(() => setHeldInOrder((p) => { const n = { ...p }; delete n[i]; return n; }));
      if (busyOrGone) continue;
      releasingInOrder.current.add(i);
      queueMicrotask(() => { void handleListOnEbay(i).finally(() => releasingInOrder.current.delete(i)); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads this render's state
  }, [heldInOrder, listStatus, scheduledFor, results, lotOf, customSkus]);

  // Haul cost in one tap: spread over every item not yet listed, by price
  // (a $40 jacket carries more of the bag than a $12 tee), to the cent.
  function applyHaulCost() {
    const total = parseMoneyText(haulCost);
    if (total === null || total <= 0) { setHaulMsg("Type what the haul cost first."); return; }
    const idx = results.map((r, i) => i).filter((i) => !results[i].pending && !results[i].error && listStatus[i] !== "listed");
    if (!idx.length) return;
    const split = splitHaulCost(total, idx.map((i) => ({ id: String(i), price: parseMoneyText(priceTextFor(i)) })), "price");
    setCosts((prev) => ({ ...prev, ...Object.fromEntries(idx.map((i) => [i, String(split[String(i)])])) }));
    idx.forEach(markEdited);
    setHaulMsg(`$${total.toFixed(2)} split across ${idx.length} item${idx.length === 1 ? "" : "s"} by price. Saved to the drafts automatically.`);
  }

  function undoAutoList(i: number) {
    autoUndone.current.add(i);
    dropServerAutoList(i);
    setAutoListAt((prev) => { const n = { ...prev }; delete n[i]; return n; });
  }

  async function handleListAllOnEbay(onlyReady = false, only?: number[], scheduleAt?: string) {
    // SKU order (Sel, Dec 12): the batch goes on eBay lowest SKU first, so the
    // store and the shelf stay in step. Saves still run 3 at a time; hand-off
    // to the publish queue waits its turn (see flush below).
    const indices = inSkuOrder(results
      .map((_, i) => i)
      .filter((i) => !results[i].error && !results[i].pending && listStatus[i] !== "listed" && listStatus[i] !== "listing")
      .filter((i) => !onlyReady || isReadyItem(i))
      .filter((i) => !only || only.includes(i)), (i) => customSkus[i]);
    // A scheduled batch starts one minute apart, in the same order.
    const startAt = scheduleAt ? staggeredTimes(scheduleAt, indices.length) : [];

    if (indices.length === 0) return;
    setHeldInOrder((prev) => { const n = { ...prev }; for (const i of indices) delete n[i]; return n; });
    if (!only && !(await confirmAction({
      title: `List ${indices.length}${onlyReady ? " ready" : ""} item${indices.length === 1 ? "" : "s"} on eBay?`,
      message: "They publish in the background — keep working or leave this page; progress shows in the tray.",
      confirmLabel: "List now",
    }))) return;

    setListingAll(true);
    setBatchCancelled(false);
    cancelRef.current = false;
    setListingAllProgress({ done: 0, total: indices.length });
    setError(null);

    const queue = getPublishQueue();
    let queued = 0;
    let notReady = 0;
    let done = 0;
    let cursor = 0;
    const SAVE_CONCURRENCY = 3;
    // Speed plan P2: with the server queue available, publishing runs on the
    // server (keeps going with the phone locked); otherwise the in-app queue.
    let viaServer = bgAvailable === true;
    // No work lost (Dec 2026): each item goes to the server the moment it is
    // checked and saved -- not all at the end -- so a phone that dies halfway
    // through "List all" still gets everything it prepared listed.
    const publishBatchId = crypto.randomUUID();
    let announced = false;
    // Tray thumbnail: the uploaded copy outlives this page (blob previews are freed on leave).
    const inAppQueue = (idx: number, draftId: string, when?: string) =>
      queue.enqueue({ draftId, title: results[idx].suggestedTitle ?? "Untitled",
        thumbnail: (groups[idx]?.[0] !== undefined ? uploadedPhotoUrls.current[groups[idx][0]] ?? photos[groups[idx][0]]?.previewUrl : null) ?? null, ...(when ? { scheduleAt: when } : {}) });
    async function handToServer(idx: number, draftId: string, when?: string) {
      if (viaServer) {
        try {
          const r = await publishReady(publishBatchId, [draftId], when ? { scheduleAt: when } : {});
          if (r?.available === false) throw new Error("unavailable");
          setServerPublish((prev) => trackServerPublish(prev, publishBatchId, draftId, idx));
          if (!announced) { announced = true; window.dispatchEvent(new Event("listflow:jobs-started")); }
          return;
        } catch {
          viaServer = false; // server queue didn't take it: publish from the app instead
        }
      }
      inAppQueue(idx, draftId, when);
    }

    // Ordered hand-off: saves finish in any order, but item k is handed to the
    // queue only after items 0..k-1 were handed over (or turned out not ready).
    const prepared: Array<string | null | undefined> = new Array(indices.length).fill(undefined);
    let next = 0;
    let slot = 0;
    let flushing: Promise<void> = Promise.resolve();
    const flush = () => {
      flushing = flushing.then(async () => {
        while (next < indices.length && prepared[next] !== undefined) {
          const pos = next++;
          const idx = indices[pos];
          const draftId = prepared[pos];
          if (draftId) {
            const when = scheduleAt ? startAt[slot++] : undefined;
            if (skuNotSaved.current[idx] && !when) { void handleListOnEbay(idx); queued++; continue; }
            await handToServer(idx, draftId, when);
            setListStatus((prev) => ({ ...prev, [idx]: "listing" }));
            if (when) setScheduledFor((prev) => ({ ...prev, [idx]: when }));
            queued++;
          }
        }
      });
      return flushing;
    };

    async function worker() {
      while (cursor < indices.length) {
        await waitForBatchResume();
        if (cancelRef.current) return;
        // Re-check after the await (Dec 4 hardening): without it, 2 of the 3
        // workers ran past the end, the whole "List all" threw, the spinner
        // never stopped and -- with the server queue -- nothing was handed
        // to the server at all (items stuck on "Listing…").
        if (cursor >= indices.length) return;
        const pos = cursor++;
        const idx = indices[pos];
        const draftId = await handleListOnEbay(idx, undefined, true);
        prepared[pos] = draftId || null;
        if (!draftId) notReady++;
        await flush();
        done++;
        setListingAllProgress({ done, total: indices.length });
      }
    }

    await Promise.all(Array.from({ length: Math.min(SAVE_CONCURRENCY, indices.length) }, () => worker()));
    // Cancelled halfway: items saved after a gap still go up, in order.
    for (let k = next; k < indices.length; k++) if (prepared[k] === undefined) prepared[k] = null;
    await flush();

    setListingAll(false);
    setBatchPaused(false);
    setListingAllProgress(null);
    if (notReady > 0) {
      setError(
        queued > 0
          ? `${queued} item${queued === 1 ? " is" : "s are"} publishing in the background. ${notReady} need${notReady === 1 ? "s" : ""} a fix below first.`
          : `None of the ${notReady} items could be queued — see the notes below.`
      );
    }
  }

  // An auto-list job that didn't list: the card goes back to normal (List button).
  function releaseAutoListing(idx: number, why: string | null, batchId: string) {
    const waiting = autoListServer.current[idx];
    if (waiting && waiting !== batchId) return; // a newer job for this item is waiting
    delete autoListServer.current[idx];
    setListStatus((prev) => (prev[idx] === "listing" ? (() => { const n = { ...prev }; delete n[idx]; return n; })() : prev));
    if (why) setListErrors((prev) => ({ ...prev, [idx]: `Not auto-listed: ${why}` }));
  }

  // Items the server took over (app went to the background): follow them
  // while this page is open. Done = saved to Drafts (shown on the card);
  // failed = the card gets the reason and a Retry that runs here again.
  // Dec 11, 2026: these used to spin forever even after the server gave up.
  useEffect(() => {
    if (!serverHandoff) return;
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const d = await fetchBatches(serverHandoff.batchId).catch(() => null);
      if (stop || !d?.jobs) return;
      const failed: Array<{ i: number; error: string }> = [];
      const done: Record<number, { draftId: string; title?: string }> = {};
      const cards: Array<{ i: number; c: HandoffCard }> = [];
      for (const j of d.jobs) {
        if (j.kind !== "analyze" || !/^\d{4}$/.test(j.item_key)) continue;
        const i = Number(j.item_key);
        if (!handedOff.current.has(i)) continue;
        // Finished with everything a card needs: back as a normal card (Sel, Dec 14).
        const c = j.status === "done" ? handoffCard(j, groupsRef.current[i] ?? [], (idx) => uploadedPhotoUrls.current[idx] ?? photosForRetry.current[idx]?.url) : null;
        if (c) { cards.push({ i, c }); continue; }
        if (j.status === "done" && j.draft_id) done[i] = { draftId: j.draft_id, ...(j.result?.title ? { title: j.result.title } : {}) };
        else if (j.status === "dead" || j.status === "canceled") failed.push({ i, error: looksOutOfCredit(j.error) ? OUT_OF_CREDIT_MESSAGE : (j.error || "The server couldn't finish this item.") });
      }
      if (cards.length) {
        // The draft id goes in first (ref, then state) so nothing saves a second draft.
        for (const { i, c } of cards) { draftIdRef.current[i] = c.draftId; handedOff.current.delete(i); }
        setDraftIds((prev) => ({ ...prev, ...Object.fromEntries(cards.map(({ i, c }) => [i, c.draftId])) }));
        setGroups((prev) => {
          if (!cards.some(({ c }) => c.order)) return prev;
          const next = prev.map((g, gi) => cards.find((x) => x.i === gi && x.c.order)?.c.order ?? g);
          groupsRef.current = next;
          return next;
        });
        for (const { i, c } of cards) if (c.order) coverChosen.current.add(i);
        setResults((prev) => {
          const next = [...prev];
          for (const { i, c } of cards) next[i] = { ...c.result, ...(c.price ? { serverPrice: c.price } : {}) };
          resultsRef.current = next;
          return next;
        });
        const pick = (key: "price" | "floor" | "sku" | "cost") => Object.fromEntries(cards.filter(({ c }) => c[key]).map(({ i, c }) => [i, c[key] as string]));
        const prices = pick("price"), floors = pick("floor");
        // The floor the server worked out by itself keeps following the price; only a different one stays put.
        for (const { i, c } of cards) {
          const auto = floorFromPercent(parseMoneyText(c.price ?? ""), floorPercentFor(speedRef.current, c.result.itemType), c.cost ? parseMoneyText(c.cost) : null);
          if (auto !== null && parseMoneyText(c.floor ?? "") === auto) delete floors[i];
        }
        const skus = pick("sku"), costsIn = pick("cost");
        if (Object.keys(prices).length) setCustomPrices((prev) => ({ ...prev, ...prices }));
        if (Object.keys(floors).length) setCustomFloors((prev) => ({ ...prev, ...floors }));
        if (Object.keys(skus).length) setCustomSkus((prev) => ({ ...skus, ...prev }));
        if (Object.keys(costsIn).length) setCosts((prev) => ({ ...costsIn, ...prev }));
        setHeavyItems((prev) => ({ ...prev, ...Object.fromEntries(cards.map(({ i, c }) => [i, estimateShipping(c.result.itemType, c.result.size, c.result.material).isHeavy])) }));
        const shelves = cards.filter(({ c }) => c.storeCategory);
        if (shelves.length) setStoreCategoryChoice((prev) => ({ ...prev, ...Object.fromEntries(shelves.map(({ i, c }) => [i, { id: c.storeCategory!.id, name: c.storeCategory!.name, path: c.storeCategory!.name }])) }));
        // No template shelf: the free keyword match, same as an item finished here.
        const noShelf: AiResult[] = [];
        for (const { i, c } of cards) if (!c.storeCategory) noShelf[i] = c.result;
        if (noShelf.some(Boolean)) keywordSuggestAll(noShelf);
        setServerHandoff((prev) => (prev && handedOff.current.size ? { ...prev, count: handedOff.current.size } : null));
      }
      if (Object.keys(done).length) {
        setHandoffDone((prev) => (Object.keys(done).every((k) => prev[Number(k)]?.draftId === done[Number(k)].draftId) ? prev : { ...prev, ...done }));
      }
      if (failed.length) {
        for (const f of failed) handedOff.current.delete(f.i);
        setResults((prev) => {
          const next = [...prev];
          for (const f of failed) next[f.i] = { itemType: "", brand: "", color: "", size: "", condition: "Good - minor flaws", flaws: "", suggestedTitle: "", error: f.error };
          return next;
        });
        setServerHandoff((prev) => (prev && handedOff.current.size ? { ...prev, count: handedOff.current.size } : null));
        if (failed.some((f) => f.error === OUT_OF_CREDIT_MESSAGE)) setError(OUT_OF_CREDIT_MESSAGE);
      }
    };
    const t = window.setInterval(() => void tick(), 5000);
    const onVis = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", onVis);
    void tick();
    return () => { stop = true; window.clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keywordSuggestAll only reads the store categories; re-polling on each render isn't wanted
  }, [serverHandoff]);

  // Speed plan P2: server-side publishing status, polled while the page is open.
  const [serverPublish, setServerPublish] = useState<ServerPublishState | null>(null);
  useEffect(() => {
    if (!serverPublish) return;
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const ids = [...new Set([serverPublish.batchId, ...(serverPublish.extra ?? [])])];
      const all = await Promise.all(ids.map((b) => fetchBatches(b).catch(() => null)));
      if (stop) return;
      let open = 0;
      for (const j of all.flatMap((d) => d?.jobs ?? [])) {
        const idx = serverPublish.byDraft[j.item_key.replace(/^auto-/, "")];
        if (j.kind !== "publish" || idx === undefined) continue;
        // A draft sent again (e.g. after a failed try) follows its newest run only.
        const latest = serverPublish.latest?.[j.item_key.replace(/^auto-/, "")];
        if (latest && latest !== j.batch_id) continue;
        if (j.status === "done") {
          const res = j.result as { url?: string | null; skipped?: string } | null;
          if (res?.skipped) {
            // Auto-list stood down. Already on eBay = Listed; otherwise it stays a
            // draft Sel can list -- never left on "Listing…" (Dec 4 hardening).
            if (/already listed/i.test(res.skipped)) { if (!listedRef.current[idx]) markListed(idx, j.item_key.replace(/^auto-/, ""), null); }
            else releaseAutoListing(idx, res.skipped, j.batch_id);
            continue;
          }
          if (!listedRef.current[idx]) markListed(idx, j.item_key.replace(/^auto-/, ""), res?.url ?? null);
        }
        else if (j.status === "canceled" && j.item_key.startsWith("auto-")) { releaseAutoListing(idx, null, j.batch_id); continue; } // Undo
        else if (j.status === "dead" || j.status === "canceled") {
          if (listedRef.current[idx]) continue;
          setListStatus((prev) => (prev[idx] === "error" ? prev : { ...prev, [idx]: "error" }));
          setListErrors((prev) => ({ ...prev, [idx]: j.error ?? "Listing failed" }));
        } else open++;
      }
      // A failed poll is not "all finished": keep following until one succeeds.
      if (!open && all.every(Boolean)) setServerPublish(null);
    };
    const t = window.setInterval(() => void tick(), 4000);
    void tick();
    return () => { stop = true; window.clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- markListed reads refs/setters only
  }, [serverPublish]);

  // Mirror background-queue results back onto this page's rows while it's open.
  useEffect(() => {
    const queue = getPublishQueue();
    const sync = () => {
      const byDraft = new Map(queue.getItems().map((it) => [it.draftId, it]));
      setListStatus((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [idxStr, draftId] of Object.entries(draftIds)) {
          const it = byDraft.get(draftId);
          const idx = Number(idxStr);
          if (!it) continue;
          const st = it.status === "listed" ? "listed" : it.status === "failed" ? "error" : "listing";
          if (st === "listed") listedRef.current[idx] = true;
          else if (listedRef.current[idx]) continue; // listed since, from its card
          if (next[idx] !== st) { next[idx] = st; changed = true; }
        }
        return changed ? next : prev;
      });
      setListErrors((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [idxStr, draftId] of Object.entries(draftIds)) {
          const it = byDraft.get(draftId);
          if (it?.status === "failed" && !listedRef.current[Number(idxStr)] && next[Number(idxStr)] !== it.error) { next[Number(idxStr)] = it.error ?? "Listing failed"; changed = true; }
        }
        return changed ? next : prev;
      });
    };
    const syncUrls = () => {
      const byDraft = new Map(queue.getItems().map((it) => [it.draftId, it]));
      setListedUrls((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [idxStr, draftId] of Object.entries(draftIds)) {
          const it = byDraft.get(draftId);
          if (it?.status === "listed" && it.url && next[Number(idxStr)] !== it.url) { next[Number(idxStr)] = it.url; changed = true; }
        }
        return changed ? next : prev;
      });
    };
    const syncSpans = () => {
      const mine = new Set(Object.values(draftIds));
      const spans = queue
        .getItems()
        .filter((it) => mine.has(it.draftId) && it.startedAt && it.finishedAt)
        .map((it) => ({ start: it.startedAt as number, end: it.finishedAt as number }));
      setPublishSpans((prev) => (prev.length === spans.length && prev.every((p, k) => p.end === spans[k].end) ? prev : spans));
    };
    sync();
    syncUrls();
    syncSpans();
    const unsubA = queue.subscribe(sync);
    const unsubB = queue.subscribe(syncSpans);
    const unsubC = queue.subscribe(syncUrls);
    return () => {
      unsubA();
      unsubB();
      unsubC();
    };
  }, [draftIds]);

  // Once every item is live, the crash-recovery snapshot isn't needed.
  useEffect(() => {
    const live = results.filter((r) => !r.error);
    if (live.length > 0 && results.every((r, i) => r.error || listStatus[i] === "listed")) {
      void dropRecovery();
    }
  }, [results, listStatus]);

  function pauseBatch() {
    // A plain toggle + a side-effect call here, rather than putting the
    // API call inside setBatchPaused's updater function -- React can
    // invoke an updater function more than once for one state change
    // (Strict Mode's dev-only double-invoke), which would risk firing
    // this best-effort PATCH twice for a single click.
    const next = !batchPaused;
    setBatchPaused(next);
    // Lets a resumed session (or a future reconciliation view) see that
    // this run is paused rather than just silently stalled. Doesn't
    // block the pause itself either way.
    if (activeBatchJobIdRef.current) {
      void apiFetch(`/api/batch-jobs/${activeBatchJobIdRef.current}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next ? "paused" : "processing" }),
      }).catch(() => {});
    }
  }

  function cancelBatch() {
    cancelRef.current = true;
    pauseRef.current = false;
    setBatchPaused(false);
    setBatchCancelled(true);
    if (activeBatchJobIdRef.current) {
      void apiFetch(`/api/batch-jobs/${activeBatchJobIdRef.current}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "canceled" }),
      }).catch(() => {});
    }
  }

  // Items still open for bulk editing -- once a draft is saved (draftIds[i]
  // set), every per-item field below locks with disabled={saveStatus[i] === "saved"},
  // so bulk-applying a new value to an already-saved item would silently
  // do nothing. Errored items are excluded too; they have no editable
  // fields to apply to until retried.
  function getSelectableIndices(): number[] {
    return results
      .map((_, i) => i)
      .filter((i) => !results[i].error && !results[i].pending && saveStatus[i] !== "saved");
  }

  function toggleSelected(i: number) {
    setSelected((prev) => ({ ...prev, [i]: !prev[i] }));
  }

  function toggleSelectAll() {
    const selectable = getSelectableIndices();
    const allSelected = selectable.length > 0 && selectable.every((i) => selected[i]);
    setSelected((prev) => {
      const next = { ...prev };
      selectable.forEach((i) => {
        next[i] = !allSelected;
      });
      return next;
    });
  }

  function applyBulkCondition() {
    const targets = getSelectableIndices().filter((i) => selected[i]);
    if (targets.length === 0) return;
    const targetSet = new Set(targets);
    targets.forEach(markEdited);
    setResults((prev) => prev.map((r, i) => (targetSet.has(i) ? { ...r, condition: bulkCondition } : r)));
  }

  function applyBulkStoreCategory() {
    const targets = getSelectableIndices().filter((i) => selected[i]);
    if (targets.length === 0) return;
    const chosen = storeCategories.find((c) => c.id === bulkStoreCategoryId) ?? null;
    targets.forEach(markEdited);
    setStoreCategoryChoice((prev) => {
      const next = { ...prev };
      targets.forEach((i) => {
        next[i] = chosen;
      });
      return next;
    });
  }

  // Built once per render (was 3x: two on the button, one for the queue).
  const reviewNow = step === "results" ? reviewItemsNow() : [];
  // One review screen (Dec 23): it opens by itself, the list is behind "See all".
  const pendingReads = results.filter((r) => r?.pending).length;
  if (step !== "results") {
    if (reviewOpened) setReviewOpened(false);
  } else if (shouldOpenReview({
    opened: reviewOpened, usingList: queueOpen || editSheet !== null || listInUse.current, busy: listingAll || savingAll,
    needsNumbers: unnumbered.length > 0, items: reviewNow, decisions: queueDecisions, firstDraftId: draftIds[0] ?? null, pending: pendingReads,
  })) {
    setReviewOpened(true);
    setQueueOpen(true);
  }
  const doneSummary = batchDoneSummary(step === "results" && !listingAll ? results.map((r, i) => ({
    error: !!r?.error, pending: !!r?.pending, inLot: !!lotOf[i], status: listStatus[i] ?? "idle",
    scheduledFor: scheduledFor[i] ?? null,
    price: (() => { const n = Number(priceTextFor(i)); return Number.isFinite(n) ? n : null; })(),
  })) : []);
  // Everything went on eBay while the review was open (auto-list, another tap): on to the summary.
  if (queueOpen && doneSummary.show && reviewNow.length === 0) setQueueOpen(false);
  const doneView = doneSummary.show && !showAllDone && !queueOpen;
  const doneProblems = doneView ? results.flatMap((r, i) => {
    if (lotOf[i] || (!r?.error && listStatus[i] !== "error")) return [];
    const p = r.error ? null : problemFor(i);
    return [{ key: draftIds[i] ?? `i${i}`, draftId: r.error ? null : draftIds[i] ?? null, title: r.suggestedTitle || `Item ${i + 1}`, reason: r.error || p?.steps[0]?.text || listErrors[i] || "It didn't list. Try again." }];
  }) : [];

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-24 overflow-hidden" style={{ viewTransitionName: "batch-panel" }}>
      <div
        className="bloom d1 stagger"
        style={{ width: 240, height: 240, top: -70, left: -60, background: "var(--glow-primary)" }}
      />
      <div
        className="bloom d1 stagger"
        style={{ width: 200, height: 200, top: 10, right: -70, background: "var(--glow-secondary)" }}
      />

      <div className="flex items-center gap-3 mb-6">
        <Link href="/dashboard" aria-label="Back to Home" className="w-11 h-11 -ml-2 flex items-center justify-center rounded-xl">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <h1 className="text-xl font-medium">
          {step === "upload" ? "Add photos" : step === "grouping" || step === "review" ? "Check items" : "Review & list"}
        </h1>
      </div>
      {!online && (
        <div role="status" className="card p-3 mb-4 text-xs" data-testid="offline-banner" style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}>
          {offlineMessage(photosNeedingUpload(photos, uploadedPhotoUrls.current, uploadPromises.current).length)} AI analysis needs a connection.
        </div>
      )}

      <PhotoPickerInput
        inputRef={addPhotoInput}
        tip={false}
        disabled={adding}
        onFiles={(files) => { if (addPhotoTargetGroup !== null) void handleAddPhotosToGroup(addPhotoTargetGroup, files); }}
      />

      {(waitingForCredit || error === OUT_OF_CREDIT_MESSAGE) && (
        <div className="card p-3 mb-4 text-sm" style={{ color: "var(--danger)" }}>
          <CreditNote waiting={creditWaiting} />
        </div>
      )}
      {error && error !== OUT_OF_CREDIT_MESSAGE && (
        <div className="card p-3 mb-4 text-sm" style={{ color: "var(--danger)" }}>
          {error}
        </div>
      )}

      {recoveredBatch !== false && recoveredBatch > 0 && results.some((r, i) => !r.error && !r.pending && listStatus[i] !== "listed") && (
        <div className="card p-3 mb-4 text-sm flex items-center justify-between gap-3" style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}>
          <span>
            {(() => { const n = results.filter((r, i) => !r.error && !r.pending && listStatus[i] !== "listed").length; return `${n} item${n === 1 ? "" : "s"}`; })()} from your last batch still to list (checked with Listflow — items already on eBay show as Listed).
          </span>
          <button type="button" onClick={() => void discardRecoveredBatch()} className="underline font-medium whitespace-nowrap">
            Start fresh
          </button>
        </div>
      )}

      <IntakeProgress store={intake} showPhotos={step === "upload" && photos.length === 0} saved={uploadProgress.done} />

      {leftOutShots.length > 0 && (
        <div className="card p-3 mb-4 text-sm flex items-start gap-2" role="status" data-testid="left-out-shots">
          <span className="flex-1">
            Left out {leftOutShots.length} screenshot{leftOutShots.length === 1 ? "" : "s"} (pictures of your phone screen, not items).
          </span>
          <button
            type="button"
            className="text-xs underline"
            onClick={() => { const f = leftOutShots; setLeftOutShots([]); void handleFilesSelected(f, { keepScreenshots: true }); }}
          >
            Add them anyway
          </button>
          <button type="button" className="text-xs underline" onClick={() => setLeftOutShots([])}>OK</button>
        </div>
      )}

      {parkedNote && (
        <div className="card p-3 mb-4 text-sm flex items-start gap-2" role="status" data-testid="parked-note">
          <span className="flex-1">{parkedNote}</span>
          <button type="button" className="text-xs underline" onClick={() => setParkedNote(null)}>OK</button>
        </div>
      )}

      {partialPick && step === "upload" && !adding && (
        <div className="card p-3 mb-4 text-sm" role="status" style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }} data-testid="partial-pick">
          Listflow was closed while adding photos: <b>{partialPick.ready} of {partialPick.total}</b> were saved. Tap <b>Choose from camera roll</b> and pick the same photos again. The ones already here are skipped. Or tap <b>Make drafts</b> to go on with these.
        </div>
      )}

      {leave && !adding && !handoff && !cameraOpen && (
        <div className="card p-3 mb-4 text-sm flex items-start gap-2" role="status" data-testid="leave-status" data-safe={leave.safe}>
          {leave.safe
            ? <Check className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--success)" }} />
            : <CloudUpload className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--accent-text)" }} />}
          <span><b>{leave.title}</b> <span style={{ color: "var(--text-secondary)" }}>{leave.text}</span></span>
        </div>
      )}

      {missingPhotosNote && (
        <div className="card p-3 mb-4 text-sm" style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }} data-testid="missing-photos">
          {missingPhotosNote}
        </div>
      )}

      {showUsageWarning && (
        <div
          className="card p-3 mb-4 text-sm flex items-center gap-2"
          style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: "var(--danger)" }} />
          <span>{usageWarningMessage}</span>
        </div>
      )}

      {ebayConnected === false && (
        <div
          className="card p-3 mb-4 text-sm flex items-center gap-2"
          style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: "var(--danger)" }} />
          <span>
            eBay isn&apos;t connected. You can still upload and review items, but reconnect before
            listing them, or they&apos;ll only be saved as drafts.{" "}
            <a href="/api/ebay/connect" className="underline font-medium">Connect eBay →</a>
          </span>
        </div>
      )}

      {canSaveToPhotos && !cameraOpen && (
        <div className="card p-3 mb-4 flex items-center gap-3" role="status">
          <Download className="w-5 h-5 flex-none" style={{ color: "var(--accent-text)" }} />
          <p className="flex-1 text-sm">Keep a copy of the {cameraOriginals.length} photo{cameraOriginals.length === 1 ? "" : "s"} you took?</p>
          <button type="button" onClick={() => void saveOriginalsToPhotos()} disabled={savingToPhotos} className="btn btn-primary text-sm min-h-[44px] px-3 flex-none">
            {savingToPhotos ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Save to Photos
          </button>
          <button type="button" onClick={() => setCameraOriginals([])} aria-label="No thanks" className="tap p-2 -m-1 flex-none">
            <X className="w-4 h-4" style={{ color: "var(--text-tertiary)" }} />
          </button>
        </div>
      )}

      {step === "upload" && (
        <>
          {photos.length === 0 && (
            <p className="text-xs mb-3 px-1" style={{ color: "var(--text-tertiary)" }}>
              Tip: end each item with a photo of its SKU. Listflow then splits the items and starts the drafts by itself.
            </p>
          )}

          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            className="card w-full flex items-center gap-3 p-4 mb-3 text-left"
            disabled={photos.length >= MAX_PHOTOS || !!handoff || adding}
          >
            <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--bg-surface))" }}>
              <Camera className="w-5 h-5" style={{ color: "var(--accent-text)" }} />
            </span>
            <span className="flex-1">
              <span className="block text-sm font-semibold">Shoot with the batch camera</span>
              <span className="block text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                iPhone camera. Tap <b>Next item</b> between items; each one is drafted while you shoot the next.
              </span>
            </span>
          </button>
          <BatchCamera
            open={cameraOpen}
            existingCount={photos.length}
            maxPhotos={MAX_PHOTOS}
            onShot={addCameraShot}
            prepare={prepareCameraPhoto}
            onClose={(originals) => {
              setCameraOpen(false);
              if (originals.length) setCameraOriginals((prev) => [...prev, ...originals]);
              if (camStarts.current.size || camCards.current.size) setCameraFinishing(true);
            }}
            cardMode={speed.skuCardMode}
          />

          <PhotoDropZone onFiles={(files) => void handleFilesSelected(files)} label="Drop photos to add them to this batch">
          <div
            onClick={() => fileInput.current?.click()}
            role="button"
            tabIndex={0}
            aria-disabled={adding || undefined}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.current?.click(); } }}
            className={`card border-dashed text-center py-10 lg:py-16 mb-4 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]${adding ? " hidden" : ""}`}
          >
            <PhotoPickerInput
              inputRef={fileInput}
              disabled={adding}
              onOpen={() => setPickerOpen(true)}
              onClosed={() => setPickerOpen(false)}
              onFiles={(files) => void handleFilesSelected(files)}
            />
            <CloudUpload className="w-7 h-7 mx-auto text-[var(--text-secondary)] mb-2" />
            <p className="text-sm text-[var(--text-secondary)]">
              <b>Choose from camera roll</b> (up to {MAX_PHOTOS})
              <br />
              Pick every photo of every item, in the order you shot them
              <span className="hidden lg:block mt-2">On a computer: click to choose files, drag them here, or paste with ⌘V / Ctrl+V</span>
            </p>
            <p className="lg:hidden text-xs mt-3 px-6" style={{ color: "var(--text-tertiary)" }} data-testid="pick-tip">{PICK_TIP}</p>
          </div>
          </PhotoDropZone>

          {photos.length > 0 && (
            <>
              <p className="text-sm text-[var(--text-secondary)] mb-2">
                {photos.length} photo{photos.length !== 1 ? "s" : ""} selected
              </p>
              {photos.length > LARGE_BATCH_NOTICE_THRESHOLD && !anyManualMarks && (
                <p className="text-xs mb-2" style={{ color: "var(--text-tertiary)" }}>
                  Large batch: AI grouping takes a few minutes. Tip: tap
                  <SquarePlus className="inline w-3.5 h-3.5 mx-0.5 -mt-0.5" /> on the first photo of
                  each item (or <Scissors className="inline w-3.5 h-3.5 mx-0.5 -mt-0.5" /> on a SKU
                  card) to skip the wait.
                </p>
              )}
              <details className="text-xs text-[var(--text-tertiary)] mb-2" open={photos.length > 20 || undefined}>
                <summary className="cursor-pointer py-2 font-medium">Mark items yourself (optional)</summary>
                <div className="flex flex-col gap-1 pb-1">
                <p>
                  <SquarePlus className="inline w-3.5 h-3.5 -mt-0.5" /> <b>New item starts here</b>: tap it on the first photo of each item
                  (usually the front view). The photo stays in the listing.
                </p>
                <p>
                  <Scissors className="inline w-3 h-3 -mt-0.5" /> <b>SKU photo</b>: tap it on a number card/tag/bag shot that ends an item.
                  That photo is left out of the listing.
                </p>
                </div>
              </details>
              {anyManualMarks && (
                <p className="text-xs mb-2" style={{ color: "var(--accent-text)" }}>
                  {countMarkedItems(manualDividers, newItemStarts, photos.length)} items marked
                </p>
              )}
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-8 gap-2 mb-4">
                {photos.map((p, i) => {
                  const isDivider = manualDividers.has(i);
                  const isStart = newItemStarts.has(i);
                  return (
                    <div key={i} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={p.thumbUrl ?? p.previewUrl}
                        alt={`Photo ${i + 1}`}
                        onError={fallbackToServerCopy(p.url ?? uploadedPhotoUrls.current[i])}
                        loading="lazy"
                        decoding="async"
                        className="aspect-square object-cover rounded-md cursor-zoom-in"
                        onClick={() => openViewer(photos.map((x) => x.previewUrl), i)}
                        style={isDivider ? { outline: "2px solid var(--accent)", outlineOffset: 2, opacity: 0.55 } : isStart ? { outline: "2px solid var(--success)", outlineOffset: 2 } : undefined}
                      />
                      {isStart && (
                        <span className="absolute top-1 left-1 rounded px-1 text-xs font-bold text-white" style={{ background: "var(--success)" }}>New item</span>
                      )}
                      {isDivider && (
                        <span className="absolute top-1 left-1 rounded px-1 text-xs font-bold text-white" style={{ background: "var(--accent)" }}>SKU · not listed</span>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleNewItemStart(i)}
                        className="absolute bottom-1 left-1 w-9 h-9 rounded-full flex items-center justify-center"
                        style={{
                          background: isStart ? "var(--success)" : "color-mix(in srgb, black 55%, transparent)",
                          color: "white",
                        }}
                        aria-pressed={isStart}
                        aria-label={isStart ? `Photo ${i + 1}: unmark new item start` : `Photo ${i + 1}: a new item starts here`}
                        title="New item starts here (photo kept)"
                      >
                        <SquarePlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleDivider(i)}
                        className="absolute bottom-1 right-1 w-9 h-9 rounded-full flex items-center justify-center"
                        style={{
                          background: isDivider ? "var(--accent)" : "color-mix(in srgb, black 55%, transparent)",
                          color: "white",
                        }}
                        aria-pressed={isDivider}
                        title="SKU photo: ends the item, not listed"
                        aria-label={isDivider ? `Photo ${i + 1}: unmark SKU photo` : `Photo ${i + 1}: SKU/number photo (ends the item, not listed)`}
                      >
                        <Scissors className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
              {skuCardsOn && !anyManualMarks && (
                <label className="card p-3 mb-3 flex items-center gap-3 text-sm cursor-pointer" data-testid="no-sku-batch">
                  <input
                    type="checkbox"
                    className="w-5 h-5 shrink-0"
                    checked={noCardsBatch}
                    onChange={(e) => { setNoCardsBatch(e.target.checked); markerSearch.current = null; }}
                  />
                  <span>
                    <b>No SKU photos in this batch</b>
                    <span className="block text-xs" style={{ color: "var(--text-tertiary)" }}>
                      Skips the SKU search and groups the photos by look. You type the SKUs after, or number them in one tap.
                    </span>
                  </span>
                </label>
              )}
              <button
                onClick={() => void handleGroupPhotos().then((r) => (r?.clean ? handleAnalyzeBatch(r.groups) : undefined))}
                className="btn btn-primary w-full min-h-[52px] text-[15px]"
                disabled={!!handoff || adding}
              >
                <Sparkles className="w-4 h-4" />
                Make drafts
              </button>
              <p className="text-xs text-center mt-1.5" style={{ color: "var(--text-tertiary)" }}>
                {anyManualMarks || cardsForBatch ? "Drafts start right away when every item is clear; you only check the groups when something's unsure." : "You'll get a quick look at the groups first."}
              </p>
              {bgAvailable && !adding && (
                <BackgroundHandoff
                  label="Finish without me (keeps going if I close the app)"
                  note={anyManualMarks ? "Uses your markers. You won't review the groups first." : cardsForBatch ? "The server splits by your SKU photos, then analyzes each item. Anything it isn't sure about waits in Drafts for a look." : "AI groups the photos on the server, then analyzes each item. You won't review the groups first — fix any mix-ups in the drafts."}
                  busy={handoff}
                  onClick={handleGroupInBackground}
                />
              )}
            </>
          )}
        </>
      )}

      {step === "grouping" && (
        <div className="card p-8 text-center">
          <Loader2 className="w-6 h-6 mx-auto mb-3 animate-spin" />
          <p className="text-sm text-[var(--text-secondary)]">
            {groupingProgress || "AI is grouping your photos by item..."}
          </p>
          {/* Dec 22 (Sel): a batch with no SKU photos must never sit here. */}
          {cardSearchOn && (
            <button
              type="button"
              data-testid="skip-card-search"
              className="btn w-full min-h-[48px] mt-5 text-sm"
              onClick={() => skipCardSearch.current?.()}
            >
              No SKU photos in this batch — skip
            </button>
          )}
          {/* A way out (Dec 14: Sel waited 40+ minutes on this screen). */}
          <button
            type="button"
            data-testid="stop-grouping"
            className="btn w-full min-h-[44px] mt-5 text-sm"
            onClick={() => {
              groupingAbort.current?.abort();
              groupingAbort.current = null;
              setGroupingProgress("");
              setSortingStopped(true);
              setStep("upload");
            }}
          >
            Stop
          </button>
          <p className="text-xs mt-2" style={{ color: "var(--text-tertiary)" }}>
            Your photos stay. Then tap Make drafts to try again, or Finish without me to let the server do it.
          </p>
        </div>
      )}

      {step === "review" && (
        <>
          <BatchTimingsPanel timings={timingsSnap} upload={uploadProgress} />
          {unnumbered.length > 0 && <NumberItemsCard missing={unnumbered.length} onApply={numberBatchItems} />}
          <ul className="text-sm text-[var(--text-secondary)] mb-4 flex flex-col gap-1.5" data-testid="group-hints">
            <li><b>Photos in the wrong item?</b> Tap <b>Select</b> on the item, tap the photos (or tap one and press and hold another to pick everything between), then <b>New item</b>, <b>Move to</b> or <b>Take off</b>.</li>
            <li><b>One item split in two?</b> Tap <b>⋯</b> on the second one, then Join.</li>
            <li><b>Two items in one?</b> Tap <b>Select</b>, pick the first photo of the second item, then <b>New item from here</b>. Every change has <b>Undo</b>.</li>
            <li className="text-xs" style={{ color: "var(--text-tertiary)" }}>Up to {MAX_ANALYSIS_PHOTOS} photos per item are read; tags at full detail.</li>
          </ul>

          {autoFixes && (
            <details className="card p-3 mb-4 text-sm" data-testid="auto-fixes" open>
              <summary className="flex items-center gap-2 cursor-pointer list-none">
                <span className="flex-1">Fixed {autoFixes.texts.length === 1 ? "1 spot" : `${autoFixes.texts.length} spots`} by itself. Check {autoFixes.texts.length === 1 ? "it" : "them"}, then tap Analyze.</span>
                {groups === autoFixes.after ? (
                  <button type="button" className="btn text-sm min-h-[44px] px-3" data-testid="auto-fixes-undo" onClick={(e) => { e.preventDefault(); autoFixes.undo(); }}>Undo</button>
                ) : (
                  <span className="text-xs" style={{ color: "var(--text-tertiary)" }}>You changed the groups since</span>
                )}
              </summary>
              <ul className="mt-2 flex flex-col gap-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                {autoFixes.texts.map((t) => <li key={t}>{t}</li>)}
              </ul>
            </details>
          )}

          {splitSuspects.length > 0 && (
            <div role="status" data-testid="split-suspects" className="card p-3 mb-4 text-sm" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}>
              <p className="font-semibold mb-1">Check {splitSuspects.length === 1 ? "this spot" : `these ${splitSuspects.length} spots`}</p>
              <ul className="flex flex-col gap-2">
                {splitSuspects.map((sp) => (
                  <li key={sp.id} className="flex flex-col gap-1.5">
                    <span>{sp.text}</span>
                    <span className="flex flex-wrap gap-2">
                      {sp.fix && (
                        <button type="button" onClick={() => applySuspectFix(sp.id)} className="btn btn-primary text-sm min-h-[44px] px-3">
                          {sp.fix.splitAt !== undefined ? "Split it" : sp.fix.move?.to === "next" ? "Move to next item" : "Move to previous item"}
                        </button>
                      )}
                      <button type="button" onClick={() => showGroup(sp.photos[0] ?? -1, sp.group)} className="btn text-sm min-h-[44px] px-3">Show</button>
                      <button type="button" onClick={() => { teachGrouping(sp.kind, "fine"); dismissSuspect(sp.id); }} className="btn text-sm min-h-[44px] px-3">It&apos;s fine</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {groupingNotices.length > 0 && (
            <div role="status" className="card p-3 mb-4 flex items-start gap-3" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}>
              <div className="flex-1 min-w-0 text-sm">
                <p className="font-semibold mb-0.5">Quick check</p>
                {groupingNotices.map((n) => <p key={n}>{n}</p>)}
                <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>Photos marked &ldquo;Check&rdquo; below were placed automatically. If one is in the wrong item, tap Select on that item.</p>
              </div>
              <button type="button" onClick={() => setGroupingNotices([])} aria-label="Dismiss" className="tap p-2 -m-1.5 flex-none">
                <X className="w-3.5 h-3.5" style={{ color: "var(--text-tertiary)" }} />
              </button>
            </div>
          )}

          {undoStack.length > 0 && (
            <div className="card p-3 mb-4 flex items-center justify-between gap-3" data-testid="review-undo">
              <p className="text-sm min-w-0 truncate">Last change: {undoStack[undoStack.length - 1].label}</p>
              <button type="button" onClick={handleUndoRemove} className="btn text-sm min-h-[44px] px-3 flex-shrink-0 font-semibold" style={{ color: "var(--accent-text)" }}>
                Undo{undoStack.length > 1 ? ` (${undoStack.length})` : ""}
              </button>
            </div>
          )}

          <div className="flex flex-col gap-4 mb-4 lg:grid lg:grid-cols-2 lg:items-start">
            {groups.map((group, gIdx) => (
              <div
                key={gIdx}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const data = e.dataTransfer.getData("text/plain");
                  if (!data) return;
                  const { photoIndex, fromGroup } = JSON.parse(data);
                  movePhoto(photoIndex, fromGroup, gIdx);
                }}
                id={`group-card-${gIdx}`}
                className="card p-3"
              >
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs text-[var(--text-secondary)]">
                    Item {gIdx + 1} &middot; {group.length} photo
                    {group.length !== 1 ? "s" : ""}
                    {customSkus[gIdx] && <b className="text-[var(--text-primary)]" data-testid="review-sku"> &middot; SKU {customSkus[gIdx]}</b>}
                    {group.length > MAX_ANALYSIS_PHOTOS && (
                      <span style={{ color: "var(--danger)" }}>
                        {" "}
                        (only first {MAX_ANALYSIS_PHOTOS} will be analyzed)
                      </span>
                    )}
                  </p>
                  <div className="flex items-center gap-1">
                    {group.length > 1 && (
                      <button
                        type="button"
                        onClick={() => { if (selectItem === gIdx) exitSelect(); else { setSelectItem(gIdx); setPicked([]); pickAnchor.current = null; } }}
                        className={`btn text-sm min-h-[44px] px-2.5 ${selectItem === gIdx ? "btn-primary" : ""}`}
                        data-testid="select-photos"
                        aria-pressed={selectItem === gIdx}
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        {selectItem === gIdx ? "Done" : "Select"}
                      </button>
                    )}
                    {lookBusy === gIdx && (
                      <span className="text-xs flex items-center gap-1" style={{ color: "var(--text-secondary)" }}>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Splitting… {lookProgress ? `${lookProgress.done}/${lookProgress.total}` : ""}
                      </span>
                    )}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setItemMenu((m) => (m === gIdx ? null : gIdx))}
                        className="btn text-sm min-h-[44px] min-w-[40px] px-2"
                        aria-label={`More for Item ${gIdx + 1}`}
                        aria-expanded={itemMenu === gIdx}
                        data-testid="item-menu"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                      {itemMenu === gIdx && (
                        <>
                          <div className="fixed inset-0" style={{ zIndex: Z.popover }} onClick={() => setItemMenu(null)} aria-hidden />
                          <div
                            className="absolute right-0 top-full mt-1 card p-1 flex flex-col min-w-[210px]"
                            style={{ zIndex: Z.popover + 1, boxShadow: "0 6px 20px rgba(0,0,0,0.25)" }}
                            role="menu"
                          >
                            {group.length >= 2 && (
                              <button type="button" role="menuitem" className="tap text-left text-sm px-3 py-2.5 rounded-md flex items-center gap-2 disabled:opacity-40" disabled={lookBusy !== null} onClick={() => { setItemMenu(null); void splitGroupByLook(gIdx); }} data-testid="split-by-look">
                                <Scissors className="w-4 h-4" />Split by look
                              </button>
                            )}
                            {gIdx > 0 && (
                              <button type="button" role="menuitem" className="tap text-left text-sm px-3 py-2.5 rounded-md flex items-center gap-2" onClick={() => { setItemMenu(null); mergeGroupUp(gIdx); }}>
                                <ArrowUpToLine className="w-4 h-4" />Join with Item {gIdx}
                              </button>
                            )}
                            <button type="button" role="menuitem" className="tap text-left text-sm px-3 py-2.5 rounded-md flex items-center gap-2" style={{ color: "var(--danger)" }} onClick={() => { setItemMenu(null); removeGroup(gIdx); }}>
                              <Trash2 className="w-4 h-4" />Delete item
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                {lookNote && lookNote.photos.some((p) => group.includes(p)) ? (
                  <p
                    className="text-xs mb-2 rounded-md px-2 py-1.5"
                    data-testid="look-note"
                    style={{
                      color: lookNote.bad ? "var(--danger)" : "var(--text-secondary)",
                      background: lookNote.bad ? "var(--warning-bg)" : "var(--bg-page)",
                    }}
                  >
                    {lookNote.text}
                  </p>
                ) : group.length > MAX_ANALYSIS_PHOTOS ? (
                  <p
                    className="text-xs mb-2 rounded-md px-2 py-1.5"
                    data-testid="too-many-photos"
                    style={{ color: "var(--danger)", background: "var(--warning-bg)" }}
                  >
                    {group.length} photos is almost always more than one item.{" "}
                    <button type="button" className="underline font-semibold" disabled={lookBusy !== null} onClick={() => void splitGroupByLook(gIdx)}>Split by look</button>
                    {" "}or tap Select, pick the first photo of the next item, then New item from here.
                  </p>
                ) : null}
                {selectItem === gIdx && (
                  <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
                    Tap photos to pick them. Press and hold a photo to pick everything from your last tap to it.
                  </p>
                )}
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 min-h-[64px]">
                  {group.map((photoIdx, posInGroup) => {
                    const selecting = selectItem === gIdx;
                    const pickNo = selecting ? picked.indexOf(photoIdx) + 1 : 0;
                    return (
                      <div
                        key={photoIdx}
                        draggable={!selecting}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", JSON.stringify({ photoIndex: photoIdx, fromGroup: gIdx }));
                        }}
                        className="relative aspect-square"
                        style={{ WebkitTouchCallout: "none" } as React.CSSProperties}
                        onContextMenu={(e) => { if (selecting) e.preventDefault(); }}
                        onPointerDown={() => {
                          if (!selecting) return;
                          longPress.current.fired = false;
                          if (longPress.current.timer) clearTimeout(longPress.current.timer);
                          longPress.current.timer = setTimeout(() => {
                            longPress.current.fired = true;
                            tapPick(gIdx, photoIdx, true);
                            if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(20);
                          }, 500);
                        }}
                        onPointerUp={() => { if (longPress.current.timer) clearTimeout(longPress.current.timer); }}
                        onPointerLeave={() => { if (longPress.current.timer) clearTimeout(longPress.current.timer); }}
                        onPointerCancel={() => { if (longPress.current.timer) clearTimeout(longPress.current.timer); }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photos[photoIdx].thumbUrl ?? photos[photoIdx].previewUrl}
                          alt={`Photo ${photoIdx + 1}`}
                          onError={fallbackToServerCopy(photos[photoIdx].url ?? uploadedPhotoUrls.current[photoIdx])}
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          className={`w-full h-full object-cover rounded-md select-none ${selecting ? "cursor-pointer" : "cursor-zoom-in"}`}
                          style={pickNo ? { outline: "3px solid var(--accent)", outlineOffset: "-3px", opacity: 0.85 } : undefined}
                          onClick={(e) => {
                            if (!selecting) {
                              openViewer(group.map((idx) => photos[idx]?.previewUrl).filter(Boolean) as string[], posInGroup);
                              return;
                            }
                            if (longPress.current.fired) { longPress.current.fired = false; return; }
                            tapPick(gIdx, photoIdx, e.shiftKey);
                          }}
                        />
                        {selecting && (
                          <span
                            className="absolute top-1 right-1 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold pointer-events-none"
                            style={pickNo ? { background: "var(--accent)", color: "#fff" } : { background: "rgba(255,255,255,0.85)", border: "1px solid var(--glass-line)" }}
                          >
                            {pickNo || ""}
                          </span>
                        )}
                        {posInGroup === 0 && !selecting && (
                          <span className="absolute top-1 left-1 rounded px-1 text-xs font-bold pointer-events-none" style={{ background: "rgba(0,0,0,0.55)", color: "#fff" }}>{photos[photoIdx]?.autoCropped ? "Main · trimmed" : "Main"}</span>
                        )}
                        {autoPlacedPhotos.has(photoIdx) && !selecting && (
                          <span className="absolute top-1 right-1 rounded px-1 text-xs font-bold pointer-events-none" style={{ background: "var(--warning-bg)", color: "var(--danger)", border: "1px solid var(--warning-border)" }}>
                            Check
                          </span>
                        )}
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setAddPhotoTargetGroup(gIdx);
                      addPhotoInput.current?.click();
                    }}
                    className="tap aspect-square w-full rounded-md flex items-center justify-center"
                    style={{ border: "1px dashed var(--glass-line)", background: "var(--glass)" }}
                    title="Add a photo to this item"
                  >
                    <Plus className="w-4 h-4" style={{ color: "var(--text-tertiary)" }} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {(() => {
            const tray = takenOff.filter((p) => photos[p] && !groups.some((g) => g.includes(p)));
            if (!tray.length) return null;
            return (
              <details className="card p-3 mb-4" data-testid="taken-off-tray">
                <summary className="flex items-center gap-2 cursor-pointer list-none text-sm">
                  <span className="flex-1">Taken off ({tray.length}): these won&apos;t be listed</span>
                  <ChevronDown className="w-4 h-4" style={{ color: "var(--text-tertiary)" }} />
                </summary>
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 mt-3">
                  {tray.map((p) => (
                    <div key={p} className="flex flex-col gap-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photos[p].thumbUrl ?? photos[p].previewUrl} alt={`Photo ${p + 1}`} className="w-full aspect-square object-cover rounded-md opacity-70" />
                      <button type="button" onClick={() => putPhotoBack(p)} className="btn text-sm min-h-[44px] px-1">Put back</button>
                    </div>
                  ))}
                </div>
                {tray.length > 1 && (
                  <button type="button" onClick={() => putPhotoBack("all")} className="btn text-sm w-full mt-2 min-h-[44px]">Put all back</button>
                )}
              </details>
            );
          })()}

          {selectItem !== null && groups[selectItem] && (
            <>
              <div className={selectMore ? "h-52" : "h-40"} aria-hidden />
              <div
                className="fixed left-0 right-0 bottom-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
                style={{ zIndex: Z.actionBar, background: "var(--bg-surface)", borderTop: "1px solid var(--glass-line)", boxShadow: "0 -4px 16px rgba(0,0,0,0.12)" }}
                data-testid="select-bar"
              >
                {(() => {
                  const g = selectItem;
                  const group = groups[g];
                  const n = picked.length;
                  const one = n === 1;
                  const idxIn = one ? group.indexOf(picked[0]) : -1;
                  const atStart = n > 0 && group.length > 0 && picked.includes(group[0]);
                  const atEnd = n > 0 && group.length > 0 && picked.includes(group[group.length - 1]);
                  const b = "btn text-sm min-h-[44px] px-1";
                  const moveSelect = (
                    <select
                      value=""
                      disabled={!n || groups.length < 2}
                      onChange={(e) => { if (e.target.value !== "") selectAction(Number(e.target.value)); }}
                      aria-label="Move the picked photos to another item"
                      className={b}
                    >
                      <option value="">Move to…</option>
                      {groups.map((_, t) => t !== g && <option key={t} value={t}>Item {t + 1}{customSkus[t] ? ` (SKU ${customSkus[t]})` : ""}</option>)}
                    </select>
                  );
                  return (
                    <div className="max-w-2xl mx-auto">
                      <div className="flex items-center gap-2 mb-2 text-sm">
                        <span className="font-semibold flex-1 min-w-0 truncate">
                          Item {g + 1}: {n ? `${n} picked` : "tap photos to pick"}
                        </span>
                        {undoStack.length > 0 && (
                          <button type="button" className="text-xs font-semibold px-2 min-h-[44px]" style={{ color: "var(--accent-text)" }} onClick={handleUndoRemove}>Undo</button>
                        )}
                        {n > 0 && (
                          <button type="button" className="btn text-sm min-h-[44px] px-2.5" onClick={() => { setPicked([]); pickAnchor.current = null; }}>Clear</button>
                        )}
                        <button type="button" className="btn btn-primary text-sm min-h-[44px] px-3" onClick={exitSelect}>Done</button>
                      </div>
                      {one ? (
                        <div className="grid grid-cols-4 gap-1.5" data-testid="select-one">
                          <button type="button" className={b} disabled={idxIn === 0} onClick={() => selectAction("cover")}>Make main</button>
                          <button type="button" className={b} disabled={idxIn <= 0} onClick={() => selectAction("split")} title="This photo and every photo after it become a new item">
                            <SquarePlus className="w-3.5 h-3.5" />New item from here
                          </button>
                          {moveSelect}
                          <button type="button" className={b} onClick={() => selectAction("off")}><Trash2 className="w-3.5 h-3.5" />Take off</button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-1.5" data-testid="select-many">
                          <button type="button" className={b} disabled={!n || n === group.length} onClick={() => selectAction("new")}>
                            <SquarePlus className="w-3.5 h-3.5" />New item
                          </button>
                          {moveSelect}
                          <button type="button" className={b} disabled={!n} onClick={() => selectAction("off")}><Trash2 className="w-3.5 h-3.5" />Take off</button>
                        </div>
                      )}
                      <div className={`grid ${n === 1 ? "grid-cols-4" : "grid-cols-3"} gap-1.5 mt-1.5`}>
                        {n === 1 && (
                          <button type="button" className={b} data-testid="select-crop" onClick={() => void openCrop(picked[0])} title="Trim the wall or floor around the item">
                            <Crop className="w-3.5 h-3.5" />Crop
                          </button>
                        )}
                        <button type="button" className={b} disabled={!n || atStart} onClick={() => selectAction("earlier")}><ChevronLeft className="w-3.5 h-3.5" />Move earlier</button>
                        <button type="button" className={b} disabled={!n || atEnd} onClick={() => selectAction("later")}>Move later<ChevronRight className="w-3.5 h-3.5" /></button>
                        <button type="button" className={b} aria-expanded={selectMore} onClick={() => setSelectMore((v) => !v)}>
                          <MoreHorizontal className="w-3.5 h-3.5" />{selectMore ? "Less" : "More"}
                        </button>
                      </div>
                      {selectMore && (
                        <div className="grid grid-cols-3 gap-1.5 mt-1.5" data-testid="select-more">
                          <button type="button" className={b} disabled={n === group.length} onClick={() => setPicked([...group])}>Select all</button>
                          <button type="button" className={b} disabled={!n} onClick={() => setPicked(pickRest(group, picked))}>Pick rest of item</button>
                          <button type="button" className={b} disabled={g === groups.length - 1} onClick={() => selectAction("join")}>Join with next item</button>
                          <button type="button" className={b} disabled={!n || g === 0} onClick={() => selectAction("prev")}><ChevronLeft className="w-3.5 h-3.5" />To item before</button>
                          <button type="button" className={b} disabled={!n || g === groups.length - 1} onClick={() => selectAction("next")}>To item after<ChevronRight className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </>
          )}

          {cropTarget && (
            <CropSheet
              source={cropTarget.source}
              box={cropTarget.box}
              onCancel={() => setCropTarget(null)}
              onDone={async (out) => {
                const t = cropTarget;
                await applyCroppedPhoto(t.idx, t.current, out, `c${Date.now().toString(36)}`, t.source);
                setCropTarget(null);
              }}
            />
          )}
          {selectItem === null && undoToastAt > 0 && undoStack.length > 0 && (
            <div
              className="fixed left-3 right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] max-w-md mx-auto card p-3 flex items-center gap-3"
              style={{ zIndex: Z.toast, boxShadow: "0 4px 16px rgba(0,0,0,0.18)" }}
              role="status"
              data-testid="undo-toast"
            >
              <p className="text-sm flex-1 min-w-0">{undoStack[undoStack.length - 1].label}</p>
              <button type="button" onClick={handleUndoRemove} className="text-sm font-semibold px-2 min-h-[44px]" style={{ color: "var(--accent-text)" }}>Undo</button>
            </div>
          )}

          <button onClick={addNewGroup} className="btn w-full mb-4">
            <Plus className="w-4 h-4" />
            Add empty group
          </button>

          {hugeItems.length > 0 && (
            <p className="text-xs mb-2" data-testid="huge-items-warning" style={{ color: "var(--danger)" }}>
              {hugeItems.length === 1 ? `Item ${hugeItems[0] + 1} has` : `Items ${hugeItems.map((i) => i + 1).join(", ")} have`} more than {MAX_ANALYSIS_PHOTOS} photos. That is
              almost always several items stuck together. Split {hugeItems.length === 1 ? "it" : "them"} first so each one gets the right title and price.
            </p>
          )}
          <button
            onClick={() => {
              if (hugeItems.length > 0 && !hugeAck) {
                setHugeAck(true);
                document.getElementById(`group-card-${hugeItems[0]}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                return;
              }
              void handleAnalyzeBatch();
            }}
            className="btn btn-primary w-full"
            disabled={!!handoff}
          >
            <Sparkles className="w-4 h-4" />
            {hugeItems.length > 0 && hugeAck ? "Analyze anyway" : hugeItems.length > 0 ? "Show the big item" : "Analyze & price all items"}
          </button>
          {bgAvailable && (
            <BackgroundHandoff
              label="Finish without me (keeps going if I close the app)"
              note="Each item is analyzed as soon as its photos are uploaded, then lands in Drafts."
              busy={handoff}
              onClick={handleAnalyzeInBackground}
            />
          )}
        </>
      )}

      {step === "results" && doneView && (
        <BatchDoneCard
          summary={doneSummary}
          timeText={(() => { const ms = summarizeTimings(timingsSnap).totalMs; return ms > 0 ? fmtMs(ms) : null; })()}
          problems={doneProblems}
          onFix={() => {
            const first = doneProblems.find((p) => p.draftId && reviewNow.some((x) => x.draftId === p.draftId));
            if (!first) { setShowAllDone(true); setReviewView("attention"); return; }
            setReviewAt(first.draftId);
            setQueueOpen(true);
          }}
          onShowAll={() => { setShowAllDone(true); setReviewView("all"); }}
          onDone={() => { if (editDirty.current.size) runEditSyncRef.current(); flushRecovery.current(); }}
        />
      )}
      {step === "results" && (
        <div className="flex flex-col gap-4" hidden={doneView} data-testid="results-body"
          onPointerDownCapture={() => { listInUse.current = true; }} onFocusCapture={() => { listInUse.current = true; }}>
          {showAllDone && doneSummary.show && (
            <button type="button" className="btn w-full min-h-[44px]" onClick={() => setShowAllDone(false)}>Back to summary</button>
          )}
          <AIDisclaimer />
          <BatchTimingsPanel timings={timingsSnap} publishSpans={publishSpans} upload={uploadProgress} />
          {unnumbered.length > 0 && <NumberItemsCard missing={unnumbered.length} onApply={numberBatchItems} />}
          {results.length > 1 && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold stagger d1" style={{ color: "var(--text-tertiary)" }}>
                {analyzingProgress && analyzingProgress.done < analyzingProgress.total
                  ? `Analyzing — ${analyzingProgress.done}/${analyzingProgress.total} ready so far`
                  : (() => {
                      const ok = results.map((r, i) => i).filter((i) => !results[i].error && !results[i].pending);
                      const ready = ok.filter((i) => isReadyItem(i)).length;
                      return `${results.length} items · ${ready} ready${ok.length - ready > 0 ? `, ${ok.length - ready} to fix` : ""} · tap one to jump to it`;
                    })()}
                </p>
                {analyzingProgress && analyzingProgress.done < analyzingProgress.total && (
                  <div className="flex gap-2">
                    <button type="button" onClick={pauseBatch} className="text-xs underline">
                      {batchPaused ? "Resume" : "Pause"}
                    </button>
                    <button type="button" onClick={cancelBatch} className="text-xs underline">
                      Stop
                    </button>
                  </div>
                )}
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 stagger d1">
                {results.map((r, i) => {
                  const group = groups[i] ?? [];
                  const thumb = group.map((idx) => photos[idx]?.thumbUrl ?? photos[idx]?.previewUrl).find(Boolean);
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() =>
                        document.getElementById(`result-item-${i}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
                      }
                      className="relative flex-shrink-0 w-14 h-14 rounded-xl overflow-hidden active:scale-90"
                      style={{ border: "1px solid var(--glass-line)", transition: "transform .2s var(--spring)" }}
                    >
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb} onError={fallbackToServerCopy(group.map((idx) => photos[idx]?.url ?? uploadedPhotoUrls.current[idx]).find(Boolean))} alt={`Item ${i + 1}`} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                      ) : (
                        <div
                          className="w-full h-full flex items-center justify-center text-xs font-medium"
                          style={{ background: "var(--glass)", color: "var(--text-tertiary)" }}
                        >
                          #{i + 1}
                        </div>
                      )}
                      <span
                        className="absolute top-0.5 left-0.5 min-w-[20px] h-5 px-1 rounded-full flex items-center justify-center text-xs font-bold text-white"
                        style={{ background: "rgba(0,0,0,0.55)" }}
                      >
                        {i + 1}
                      </span>
                      {r.pending && (
                        <span
                          className="absolute inset-0 flex items-center justify-center"
                          style={{ background: "rgba(0,0,0,0.45)" }}
                        >
                          <Loader2 className="w-3.5 h-3.5 text-white animate-spin" />
                        </span>
                      )}
                      {r.error && (
                        <span
                          className="absolute inset-x-0 bottom-0 text-xs font-bold text-center text-white py-0.5"
                          style={{ background: "var(--danger)" }}
                        >
                          !
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {(() => {
            // Items are saved as drafts by themselves after analysis ("auto");
            // this only counts ones whose background save hasn't landed.
            const unsaved = results.filter((r, i) => !r.error && !r.pending && saveStatus[i] !== "saved" && saveStatus[i] !== "auto").length;
            const allSaved = results.every((r, i) => r.error || saveStatus[i] === "saved");
            const unlistedCount = results.filter((r, i) => !r.error && !r.pending && listStatus[i] !== "listed" && !lotOf[i]).length;
            const allListed = results.filter((r) => !r.error).length > 0 && results.every((r, i) => r.error || listStatus[i] === "listed");
            const failedCount = results.filter((r) => r.error).length;
            const failedListingCount = results.filter((r, i) => !r.error && listStatus[i] === "error").length;
            const anyRetrying = Object.values(retrying).some(Boolean);
            const readyCount = results.filter((r, i) => !r.error && !r.pending && listStatus[i] !== "listed" && listStatus[i] !== "listing" && isReadyItem(i)).length;
            // One line instead of per-card save buttons: drafts save by themselves.
            const live = results.map((r, i) => i).filter((i) => !results[i].error && !results[i].pending && listStatus[i] !== "listed" && !lotOf[i]);
            const lotsMade = [...new Map(Object.values(lotOf).map((l) => [l.id, l])).values()];
            const savingN = live.filter((i) => saveStatus[i] === "saving").length;
            const saveFailN = live.filter((i) => saveStatus[i] === "error").length;
            const savedN = live.filter((i) => !!draftIds[i] && saveStatus[i] !== "saving" && saveStatus[i] !== "error").length;
            const waitingDrafts = savedN;
            return (
              <div className="flex flex-col gap-2">
                <LotIdeasCard compact ideas={batchLotIdeas()} under={speed.lotUnder} onMade={onLotMade} onDismiss={() => setLotDismissTick((t) => t + 1)} />
                {lotsMade.map((l) => (
                  <p key={l.id} className="text-xs flex items-center gap-1.5" role="status" data-testid="lot-made-line">
                    <Check className="w-3.5 h-3.5" style={{ color: "var(--success)" }} /> Lot made: {l.title}.{" "}
                    <Link href={`/drafts/${l.id}?lot=new`} className="underline font-medium">Review &amp; list the lot</Link>
                  </p>
                ))}
                {live.length > 0 && (
                  <p className="text-xs flex items-center gap-1.5" data-testid="saved-line" role="status"
                    style={{ color: saveFailN ? "var(--danger)" : "var(--text-secondary)" }}>
                    {saveFailN > 0 ? (
                      <><AlertTriangle className="w-3.5 h-3.5" /> {saveFailN} not saved yet. Tap Retry on {saveFailN === 1 ? "that card" : "those cards"}.</>
                    ) : savingN > 0 || savedN < live.length ? (
                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving to Drafts… ({savedN} of {live.length})</>
                    ) : (
                      <><Check className="w-3.5 h-3.5" style={{ color: "var(--success)" }} /> All {live.length} saved to Drafts · edits save automatically</>
                    )}
                  </p>
                )}
                {unlistedCount > 0 && !listingAll && (
                  <button
                    type="button"
                    onClick={() => { setBackToReview(false); setReviewAt(null); setQueueOpen(true); }}
                    disabled={savingAll || reviewNow.length === 0}
                    className="btn btn-primary w-full min-h-[52px] text-[15px]"
                  >
                    <Layers className="w-4 h-4" /> Review &amp; list ({reviewNow.length})
                    <span className="text-xs font-normal opacity-80">· swipe right to approve</span>
                  </button>
                )}
                {waitingDrafts > 0 && !listingAll && saveFailN === 0 && savingN === 0 && (
                  <button
                    type="button"
                    className="text-sm underline self-center py-2"
                    style={{ color: "var(--text-secondary)" }}
                    onClick={() => {
                      if (editDirty.current.size) runEditSyncRef.current(); // send any last edit first
                      flushRecovery.current();
                      try { sessionStorage.setItem(DRAFTS_WAITING_KEY, String(waitingDrafts)); } catch { /* private mode */ }
                      router.push("/inventory?status=draft");
                    }}
                  >
                    Done for now
                  </button>
                )}
                {/* One quick path besides review: list just the items that are ready.
                    (The old "List all on eBay" also listed items that still needed a
                    look; those now go through Review & list.) */}
                {readyCount > 0 && !allListed && !listingAll && (
                  <button
                    onClick={() => void handleListAllOnEbay(true)}
                    disabled={listingAll || savingAll}
                    className="btn w-full min-h-[48px]"
                  >
                    <Upload className="w-4 h-4" /> List {readyCount} ready now
                    {unlistedCount > readyCount && <span className="text-xs font-normal opacity-80">· {unlistedCount - readyCount} need a look first</span>}
                  </button>
                )}
                {listingAll && (
                  <p className="text-sm flex items-center justify-center gap-2 py-2" role="status">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {listingAllProgress ? `Listing ${listingAllProgress.done}/${listingAllProgress.total}…` : "Listing…"}
                  </p>
                )}
                {allListed && !listingAll && (
                  <p className="text-sm flex items-center justify-center gap-2 py-2" style={{ color: "var(--success)" }} role="status">
                    <Check className="w-4 h-4" /> All listed on eBay!
                  </p>
                )}
                {listingAll && (
                  <div className="flex gap-2">
                    <button type="button" onClick={pauseBatch} className="btn flex-1 min-h-[44px]">
                      {batchPaused ? "Resume listing" : "Pause listing"}
                    </button>
                    <button type="button" onClick={cancelBatch} className="btn flex-1 min-h-[44px]">
                      Cancel remaining
                    </button>
                  </div>
                )}
                {batchCancelled && !listingAll && (
                  <p className="text-xs" style={{ color: "var(--warning-text)" }}>
                    Batch listing stopped. Completed items remain listed; the remaining items can be retried.
                  </p>
                )}
                {/* Drafts save by themselves; this only shows when a save failed. */}
                {unsaved > 0 && !allSaved && saveFailN > 0 && <button
                  onClick={handleSaveAllDrafts}
                  disabled={savingAll || listingAll}
                  className="btn w-full min-h-[44px]"
                >
                  {savingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
                  {savingAll ? "Saving..." : `Retry saving (${unsaved})`}
                </button>}
                {(failedCount > 0 || failedListingCount > 0) && (
                  <div className="flex gap-2" data-testid="retry-row">
                    {failedCount > 0 && (
                      <button
                        onClick={handleRetryAllFailed}
                        disabled={anyRetrying}
                        className="btn flex-1 min-h-[44px] text-sm"
                      >
                        {anyRetrying ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
                        {anyRetrying ? "Retrying..." : `${failedCount} couldn't be read · Retry`}
                      </button>
                    )}
                    {failedListingCount > 0 && (
                      <button
                        onClick={() => void handleRetryFailedListings()}
                        disabled={listingAll}
                        className="btn flex-1 min-h-[44px] text-sm"
                      >
                        {listingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
                        {listingAll ? "Retrying..." : `${failedListingCount} didn't list · Retry`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
          {(() => {
            const selectable = getSelectableIndices();
            if (selectable.length === 0) return null;
            const selectedCount = selectable.filter((i) => selected[i]).length;
            const allSelected = selectedCount > 0 && selectedCount === selectable.length;
            const panelOpen = selectedCount > 0 && bulkOpen;
            return (
              <div className="card p-3 flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <button
                    onClick={toggleSelectAll}
                    className="flex items-center gap-2 text-sm font-medium flex-1 min-w-0"
                  >
                    {allSelected ? (
                      <CheckSquare className="w-4 h-4 text-[var(--accent-text)] flex-shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-[var(--text-tertiary)] flex-shrink-0" />
                    )}
                    <span className="truncate">
                      {selectedCount > 0 ? `${selectedCount} selected` : `Select items to bulk-edit (${selectable.length})`}
                    </span>
                  </button>
                  {selectedCount > 0 && (
                    <button
                      onClick={() => setBulkOpen((v) => !v)}
                      aria-label={panelOpen ? "Collapse bulk edit" : "Expand bulk edit"}
                      className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      <ChevronDown
                        className="w-4 h-4"
                        style={{ transition: "transform .25s var(--spring)", transform: panelOpen ? "rotate(180deg)" : "none" }}
                      />
                    </button>
                  )}
                </div>
                <div className="accordion" style={{ gridTemplateRows: panelOpen ? "1fr" : "0fr" }}>
                  <div className="min-h-0 overflow-hidden">
                    <div className="flex flex-col gap-2 pt-2 mt-1 border-t border-[var(--border)]">
                      <div className="flex items-center gap-2">
                        <select
                          className="input flex-1 text-xs"
                          value={bulkCondition}
                          onChange={(e) => setBulkCondition(e.target.value as Condition)}
                        >
                          {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <button onClick={applyBulkCondition} className="btn text-sm px-3 py-1.5 whitespace-nowrap">
                          Set condition
                        </button>
                      </div>
                      {storeCategories.length > 0 && (
                        <div className="flex items-center gap-2">
                          <select
                            className="input flex-1 text-xs"
                            value={bulkStoreCategoryId}
                            onChange={(e) => setBulkStoreCategoryId(e.target.value)}
                          >
                            <option value="">— None —</option>
                            {storeCategories.map((c) => (
                              <option key={c.id} value={c.id}>{c.path}</option>
                            ))}
                          </select>
                          <button onClick={applyBulkStoreCategory} className="btn text-sm px-3 py-1.5 whitespace-nowrap">
                            Set category
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
          {serverHandoff && (
            <div className="card p-3 text-sm flex flex-wrap items-center gap-2" data-testid="server-handoff">
              <span className="flex-1">{handoffMessage(serverHandoff.count)}</span>
              <Link href={`/batches?batch=${serverHandoff.batchId}`} className="btn text-sm py-1 px-2">Open in Batches</Link>
            </div>
          )}
          {speed.costTracking === "per_haul" && results.some((r) => !r.pending && !r.error) && (
            <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="haul-cost">
              <span style={{ color: "var(--text-secondary)" }}>Haul cost (optional):</span>
              <CurrencyInput size="sm" className="w-24" value={haulCost} onChange={setHaulCost} placeholder="0.00" aria-label="What this haul cost" />
              <button type="button" className="btn text-sm py-1 px-2" onClick={applyHaulCost}>Split by price</button>
              {haulMsg && <span style={{ color: "var(--text-secondary)" }}>{haulMsg}</span>}
            </div>
          )}
          {results.some((r) => !r.pending && !r.error) && (
            <div className="flex items-center gap-2 text-xs" role="group" aria-label="Review view">
              <span style={{ color: "var(--text-secondary)" }}>Show:</span>
              <button type="button" className={`btn text-sm py-1 px-2 ${reviewView === "attention" ? "btn-primary" : ""}`} onClick={() => setReviewView("attention")}>Needs a look first</button>
              <button type="button" className={`btn text-sm py-1 px-2 ${reviewView === "all" ? "btn-primary" : ""}`} onClick={() => setReviewView("all")}>Everything</button>
              {autoListOn && <span style={{ color: "var(--text-secondary)" }}>Auto-list is on: Ready items list after 10 min (Undo any time before).</span>}
            </div>
          )}
          {/* Desktop (lg): item cards two-up. Phones: same single column. */}
          <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
          {results.map((result, i) => inEditSheet(i, (() => {
            const group = groups[i] ?? [];
            const groupPhotos = group.map((idx) => photos[idx]?.previewUrl).filter(Boolean) as string[];
            // Small copies for the grid; the viewer opens the full photos.
            const groupThumbs = group.map((idx) => photos[idx]?.thumbUrl ?? photos[idx]?.previewUrl).filter(Boolean) as string[];
            const status = saveStatus[i] ?? "idle";
            // Server copies, same order: a picture that won't load falls back to it.
            const groupServer = group.filter((idx) => photos[idx]?.previewUrl).map((idx) => photos[idx]?.url ?? uploadedPhotoUrls.current[idx]);

            // Listed: the card closes to one line. It's no longer a draft and
            // can't be edited or saved from here (edit it from Inventory → Live).
            if (lotOf[i]) {
              return (
                <div key={i} id={`result-item-${i}`} className="card p-3 flex items-center gap-3" data-in-lot="true">
                  {groupPhotos[0] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={groupPhotos[0]} onError={fallbackToServerCopy(groupServer[0])} alt="" loading="lazy" decoding="async" className="w-12 h-12 rounded-md object-cover flex-shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">In a lot</p>
                    <p className="text-xs truncate" style={{ color: "var(--text-secondary)" }}>{result.suggestedTitle || `Item ${i + 1}`}{customSkus[i] ? ` · SKU ${customSkus[i]}` : ""}</p>
                  </div>
                  <Link href={`/drafts/${lotOf[i].id}?from=${encodeURIComponent("/batch-upload")}`} className="text-xs underline font-medium whitespace-nowrap">Open lot</Link>
                </div>
              );
            }
            if (listStatus[i] === "listed") {
              return (
                <div key={i} id={`result-item-${i}`} className="card p-3" data-listed="true">
                  <div className="flex items-center gap-3">
                    {groupPhotos[0] && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={groupPhotos[0]} onError={fallbackToServerCopy(groupServer[0])} alt="" loading="lazy" decoding="async" className="w-12 h-12 rounded-md object-cover flex-shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold flex items-center gap-1" style={{ color: "var(--success)" }}>
                        {scheduledFor[i] ? <><CalendarClock className="w-4 h-4" /> Scheduled · {formatScheduled(scheduledFor[i])}</> : <><Check className="w-4 h-4" /> Listed ✓</>}
                      </p>
                      <p className="text-xs truncate" style={{ color: "var(--text-secondary)" }}>{result.suggestedTitle || `Item ${i + 1}`}</p>
                    </div>
                    {listedUrls[i] && (
                      <a href={listedUrls[i]} target="_blank" rel="noopener noreferrer" className="text-xs underline font-medium whitespace-nowrap">
                        View on eBay
                      </a>
                    )}
                  </div>
                  {listMissingAspects[i]?.length > 0 && (
                    <p className="text-xs mt-2" style={{ color: "var(--warning-text)" }}>
                      eBay wants these fields for this category: <strong>{listMissingAspects[i].join(", ")}</strong>. Add them on eBay.
                    </p>
                  )}
                  {listStoreCategoryWarnings[i] && (
                    <p className="text-xs mt-2" style={{ color: "var(--warning-text)" }}>{listStoreCategoryWarnings[i]}</p>
                  )}
                </div>
              );
            }

            if (result.pending) {
              return (
                <div key={i} id={`result-item-${i}`} className="card overflow-hidden">
                  {groupPhotos.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto px-4 pt-4 pb-2 snap-x snap-mandatory">
                      {groupPhotos.map((url, pi) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={pi}
                          src={url}
                          alt={`Photo ${pi + 1}`}
                          onError={fallbackToServerCopy(groupServer[pi])}
                          loading="lazy"
                          decoding="async"
                          className="h-36 w-36 object-cover rounded-lg flex-shrink-0 snap-start opacity-60 cursor-zoom-in"
                          onClick={() => openViewer(groupPhotos, pi)}
                        />
                      ))}
                    </div>
                  )}
                  {handedOff.current.has(i) && handoffDone[i] ? (
                    <div className="px-4 pb-4 text-sm text-[var(--text-secondary)]" data-testid="handed-off-done">
                      Done on the server and saved to Drafts{handoffDone[i].title ? `: ${handoffDone[i].title}` : ""}. <Link href={`/drafts/${handoffDone[i].draftId}?from=${encodeURIComponent("/batch-upload")}`} className="underline">Open it</Link>
                    </div>
                  ) : handedOff.current.has(i) && serverHandoff ? (
                    <div className="px-4 pb-4 text-sm text-[var(--text-secondary)]" data-testid="handed-off">
                      Finishing on the server (the app was in the background). <Link href={`/batches?batch=${serverHandoff.batchId}`} className="underline">See it in Batches</Link>
                    </div>
                  ) : (
                  <div className="px-4 pb-4 flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Analyzing item {i + 1}...
                  </div>
                  )}
                </div>
              );
            }

            if (result.error) {
              return (
                <div key={i} id={`result-item-${i}`} className="card p-4">
                  <p className="text-sm font-medium mb-1">Item {i + 1}</p>
                  <p className="text-sm mb-3" style={{ color: "var(--danger)" }}>
                    {result.error}
                  </p>
                  <button
                    onClick={() => handleRetry(i)}
                    disabled={retrying[i]}
                    className="btn w-full"
                  >
                    {retrying[i] ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <RotateCw className="w-4 h-4" />
                    )}
                    {retrying[i] ? "Retrying..." : "Retry this item"}
                  </button>
                </div>
              );
            }

            const livePricing = result.pricing && !result.pricing.noData ? result.pricing : null;
            const suggestion: PriceSuggestion =
              livePricing ??
              getPriceSuggestion(
                result.condition,
                Boolean(result.flaws && result.flaws.trim().length > 0),
                heavyItems[i] ?? estimateIsHeavy(result.itemType, result.material),
                result.itemType,
                result.size,
                defaultShippingMode
              );
            const pricingAttempted = Boolean(result.pricing);
            const pricingReady = Boolean(livePricing);
            const pricingNoData = pricingAttempted && !livePricing;
            const priceCheck = priceCheckFor(i, suggestion);
            const readiness = getListingReadiness({
              photoCount: group.length,
              title: result.suggestedTitle,
              price: priceCheck.price,
              bestOfferFloor: floorTextFor(i, suggestion),
              condition: result.condition,
              shippingMode: defaultShippingMode,
              missingRequiredSpecifics: result.missingRequired,
              categoryNeedsReview: result.categoryNeedsReview,
              categoryIssues: result.issues,
              invalidSpecifics: result.invalidSpecifics,
              storeCategoryIssue: storeCategoryConflict({ title: result.suggestedTitle, itemType: result.itemType }, storeCategoryChoice[i]),
              brand: result.brand ?? null, description: result.description ?? null, subject: result.character ?? null, authenticityChecked: !!result.authenticityChecked,
      mixedPhotos: mixedFor(i),
            });
            const locked = isCardLocked(saveStatus[i], listStatus[i]);
            const storeIssue = storeCategoryConflict({ title: result.suggestedTitle, itemType: result.itemType }, storeCategoryChoice[i]);
            const check = gateFor(i)?.check ?? { ready: false, reasons: [] };
            const itemConfidence = withReadyCheck(withPriceCheck(currentConfidence(result, group.length), priceCheck), check);
            const waitMs = autoListAt[i] !== undefined ? autoListAt[i] : null; // due time (ms); the countdown ticks itself
            const itemReady = check.ready;
            const needs = [...new Set(check.reasons.map((r) => r.field))];
            const priceIsGuess = check.reasons.some((r) => r.field === "Price") && priceCheck.ok && !sellerPriced(i);
            // Simpler cards (Dec 7): a Ready item shows photo, title and price;
            // everything else opens with "Edit details". Items that need a look
            // open fully so the fields to fix are in view.
            const showDetails = expandedCards[i] ?? !itemReady;

            // Items where every doubt has a one-tap answer stay short too, with
            // the answers right on the row (Dec 31).
            const quick = itemReady || locked ? null : quickFor(i, [...new Set([...check.reasons, ...(gateFor(i)?.confidence.reasons ?? []).filter((r) => r.points >= 15)].map((r) => r.message))]);
            const quickRow = !!quick && quick.questions.length > 0 && quick.rest.length === 0;

            // Speed plan P1-7: Ready items fold to one line on the review screen.
            // A title being typed keeps its row: a half-typed title must not flip the card open.
            if (((reviewView === "attention" && (itemReady || quickRow) && !expandedReady.has(i)) || closedCards.has(i) || titleEdit?.i === i) && listStatus[i] !== "error") {
              const title = result.suggestedTitle || `Item ${i + 1}`;
              const tLen = (result.suggestedTitle ?? "").length;
              const editing = titleEdit?.i === i;
              const busy = listStatus[i] === "listing" || listStatus[i] === "saving";
              // An empty box is never a title: it keeps the one from before the edit.
              const typeTitle = (value: string) => {
                const v = value.trim() || titleEdit?.was || "";
                if (v !== result.suggestedTitle) { markEdited(i); setResults((prev) => prev.map((r, j) => (j === i ? { ...r, suggestedTitle: v } : r))); }
              };
              return (
                <div key={i} id={`result-item-${i}`} className="card p-3" data-ready-compact="true">
                  <div className="flex items-center gap-2">
                    {groupPhotos[0] && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={groupPhotos[0]} onError={fallbackToServerCopy(groupServer[0])} alt="" loading="lazy" decoding="async" className="w-10 h-10 rounded-md object-cover flex-shrink-0" />
                    )}
                    {itemReady ? (
                      <p className="text-xs font-semibold flex items-center gap-1" style={{ color: "var(--success)" }}>
                        <Check className="w-3 h-3" /> Ready{customSkus[i] ? ` · SKU ${customSkus[i]}` : ""}
                      </p>
                    ) : (
                      <p className="text-xs font-semibold" style={{ color: "var(--warning-text)" }} data-testid="row-needs">
                        Needs a look{needs.length ? `: ${needs.slice(0, 3).join(", ")}` : ""}{customSkus[i] ? ` · SKU ${customSkus[i]}` : ""}
                      </p>
                    )}
                  </div>
                  {/* The whole title, as buyers will see it (Sel, Dec 12): never cut off. Tap to fix it here. */}
                  {editing ? (
                    <div className="mt-2" data-testid="title-edit">
                      <textarea
                        className="input w-full text-[16px] leading-snug"
                        rows={3}
                        maxLength={80}
                        autoFocus
                        value={titleEdit.value}
                        onChange={(e) => { const value = e.target.value.replace(/\n/g, " "); setTitleEdit({ ...titleEdit, value }); typeTitle(value); }}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setTitleEdit(null); } }}
                      />
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-xs flex-1" style={{ color: titleEdit.value.length >= 78 ? "var(--warning-text)" : "var(--text-tertiary)" }}>{titleEdit.value.length}/80</span>
                        <button type="button" className="btn text-sm min-h-[44px] px-3" onClick={() => { typeTitle(titleEdit.was); setTitleEdit(null); }}>Undo</button>
                        <button type="button" className="btn btn-primary text-sm min-h-[44px] px-3" data-testid="title-save" onClick={() => setTitleEdit(null)}>Done</button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="tap mt-2 w-full text-left text-[15px] font-medium leading-snug break-words"
                      style={{ color: "var(--text-primary)" }}
                      onClick={() => setTitleEdit({ i, value: result.suggestedTitle ?? "", was: result.suggestedTitle ?? "" })}
                      data-testid="full-title"
                      aria-label={`Title: ${title}. Tap to change it.`}
                    >
                      {title}{" "}
                      <span className="text-xs font-normal whitespace-nowrap" style={{ color: tLen >= 78 || tLen < 40 ? "var(--warning-text)" : "var(--text-tertiary)" }}>{tLen}/80</span>
                    </button>
                  )}
                  {/* What to check at a glance (speed review, Dec 18): brand, size,
                      condition and every photo of the item, without opening it. */}
                  {(() => {
                    const facts = [result.brand, result.size ? `Size ${result.size}` : "", result.condition].filter((x) => x && String(x).trim()).join(" · ");
                    return facts ? <p className="text-sm mt-1" style={{ color: "var(--text-secondary)" }} data-testid="row-facts">{facts}</p> : null;
                  })()}
                  {groupPhotos.length > 1 && (
                    <div className="flex gap-1 mt-2 overflow-x-auto" data-testid="row-photos">
                      {groupPhotos.slice(1, 9).map((u, k) => (
                        <button key={k} type="button" className="shrink-0" onClick={() => openCard(i)} aria-label={`Photo ${k + 2} of ${groupPhotos.length}. Open the item`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={u} onError={fallbackToServerCopy(groupServer[k + 1])} alt="" loading="lazy" decoding="async" className="w-11 h-11 rounded object-cover" />
                        </button>
                      ))}
                      {groupPhotos.length > 9 && (
                        <button type="button" className="shrink-0 w-11 h-11 rounded text-xs font-semibold" style={{ background: "var(--glass)" }} onClick={() => openCard(i)}>+{groupPhotos.length - 9}</button>
                      )}
                    </div>
                  )}
                  {!customSkus[i] && !listedRef.current[i] && (() => {
                    if (quickRow) return null; // asked below, with the rest
                    const next = skuSuggestFor(i);
                    return next ? (
                      <button type="button" className="tap mt-2 rounded-lg px-3 min-h-[44px] text-sm font-semibold" data-testid="row-sku-suggest"
                        style={{ background: "var(--warning-bg)", color: "var(--warning-text)", border: "1px solid var(--warning-border)" }}
                        onClick={async () => { if (!(await askSkuLive(i, next))) return; markEdited(i); touchField(i, "sku"); setCustomSkus((prev) => ({ ...prev, [i]: next })); }}>
                        SKU {next}? Tap to use it
                      </button>
                    ) : null;
                  })()}
                  {quickRow && quick && (
                    <div className="mt-2"><QuickAnswers questions={quick.questions} disabled={busy} onAnswer={(k, v) => answerQuick(i, k, v)} /></div>
                  )}
                  {skuNotes[i] && !customSkus[i] && (
                    <p className="text-xs mt-1" style={{ color: "var(--warning-text, var(--danger))" }} data-testid="sku-note">SKU {skuNotes[i].match(/SKU (\S+)/)?.[1]} was already used, so this was saved without one. Tap Open to type it.</p>
                  )}
                  {heldInOrder[i] && (
                    <p className="text-xs font-medium mt-1" data-testid="held-in-order">Approved · lists after SKU {heldInOrder[i]} (keeps your store in SKU order)</p>
                  )}
                  {waitMs !== null && (
                    <p className="text-xs font-medium mt-1" data-testid="auto-list-wait">Listing by itself in <AutoListCountdown at={waitMs} /></p>
                  )}
                  <div className="flex items-center gap-3 mt-2">
                    <p className="text-sm flex-1 min-w-0" style={{ color: "var(--text-secondary)" }}>
                      ${priceTextFor(i, suggestion) || "—"}{floorTextFor(i, suggestion) ? ` · lowest offer $${floorTextFor(i, suggestion)}` : ""}
                    </p>
                    <button type="button" className="text-xs underline" onClick={() => openCard(i)}>Open</button>
                    {waitMs !== null ? (
                      <button type="button" className="btn min-h-[44px] w-24 text-sm" onClick={() => undoAutoList(i)}>Undo</button>
                    ) : heldInOrder[i] ? (
                      <button type="button" className="btn min-h-[44px] w-24 text-sm" onClick={() => listNowAnyway(i)} data-testid="list-now-anyway">List now anyway</button>
                    ) : (
                      <button type="button" className="btn btn-primary min-h-[44px] w-24 text-sm" disabled={busy || editing || !itemReady} onClick={() => listInTurn(i)}>
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "List"}
                      </button>
                    )}
                  </div>
                </div>
              );
            }
            return (
              <div key={i} id={`result-item-${i}`} className="card overflow-hidden">
                <div className="flex items-start">
                  <div className="flex-1 min-w-0"><ConfidenceBadge confidence={itemConfidence} /></div>
                  {/* Done editing: back to a short row in the list (Sel, Dec 12). */}
                  <button
                    type="button"
                    className="tap flex items-center gap-1 text-sm font-medium px-3 min-h-[44px]"
                    style={{ color: "var(--text-secondary)" }}
                    data-testid="close-card"
                    onClick={() => {
                      setTitleEdit(null);
                      setExpandedReady((prev) => { const next = new Set(prev); next.delete(i); return next; });
                      setClosedCards((prev) => new Set(prev).add(i));
                      window.setTimeout(() => document.getElementById(`result-item-${i}`)?.scrollIntoView({ block: "nearest" }), 30);
                    }}
                  >
                    <X className="w-4 h-4" /> Close
                  </button>
                </div>
                {needs.length > 0 && (
                  <p className="text-xs px-4 pt-2 font-medium" style={{ color: "var(--warning-text)" }} data-testid="needs-look">
                    Needs a look: {needs.slice(0, 5).join(", ")}
                  </p>
                )}
                {/* Redo this item with the AI (a photo didn't load, or for a better title). Always there, also after coming back. */}
                <div className="flex justify-end px-4 pt-2">
                  <button
                    type="button"
                    className="text-xs underline flex items-center gap-1"
                    style={{ color: "var(--text-secondary)" }}
                    disabled={!!retrying[i]}
                    onClick={() => void handleRetry(i)}
                    data-testid="redo-item"
                  >
                    <RefreshCw className={`w-3 h-3 ${retrying[i] ? "animate-spin" : ""}`} />
                    {retrying[i] ? "Redoing…" : "Redo with AI"}
                  </button>
                </div>
                {redoNotes[i] && <p className="text-xs px-4 pt-1 text-right" style={{ color: "var(--text-secondary)" }} data-testid="redo-note">{redoNotes[i]}</p>}
                {saveStatus[i] !== "saved" && (
                  <div className="flex items-center gap-2 px-4 pt-3">
                    <button
                      onClick={() => toggleSelected(i)}
                      className="flex items-center gap-2 text-xs text-[var(--text-tertiary)] flex-1"
                    >
                      {selected[i] ? (
                        <CheckSquare className="w-4 h-4 text-[var(--accent-text)]" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                      Item {i + 1}
                    </button>
                    {status === "auto" && (
                      // Auto-saved in the background right after analysis
                      // (see the effect above handleListOnEbay) — reassures
                      // the seller this item is already safe to walk away
                      // from, without implying they've reviewed and
                      // confirmed it the way an explicit "Save draft" does.
                      <span
                        className="flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full"
                        style={{ background: "var(--glass)", color: "var(--text-tertiary)" }}
                        title="Saved as a draft. Your edits save by themselves."
                      >
                        <Check className="w-3 h-3" />
                        Saved
                      </span>
                    )}
                  </div>
                )}
                {/* Show the full group so every photo is easy to review. Edits go
                    through Select (Dec 18, Sel: arrows + bin on every photo were too much). */}
                {groupPhotos.length > 0 && (() => {
                  const selecting = cardSelect?.item === i;
                  const picks = selecting ? cardSelect!.picks : [];
                  const n = picks.length;
                  const pb = "btn text-sm min-h-[44px] px-2.5 flex items-center gap-1 disabled:opacity-40";
                  return (
                    <>
                      <div className="flex items-center justify-between px-4 pt-4">
                        <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                          {selecting ? (n ? `${n} picked` : "Tap photos to pick") : `${group.length} photo${group.length === 1 ? "" : "s"}`}
                        </span>
                        <button
                          type="button"
                          className={`btn text-sm py-1 px-3 min-h-[44px] ${selecting ? "btn-primary" : ""}`}
                          disabled={locked}
                          data-testid="card-select"
                          onClick={() => setCardSelect(selecting ? null : { item: i, picks: [] })}
                        >
                          {selecting ? "Done" : "Select"}
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2 px-4 pt-2 pb-2">
                        {groupPhotos.map((url, pi) => {
                          const id = group[pi];
                          const pickNo = picks.indexOf(id);
                          return (
                            <div key={pi} className="relative aspect-square">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={groupThumbs[pi] ?? url}
                                alt={`Photo ${pi + 1}`}
                                onError={fallbackToServerCopy(groupServer[pi])}
                                loading="lazy"
                                decoding="async"
                                className={`w-full h-full object-cover rounded-lg ${selecting ? "cursor-pointer" : "cursor-zoom-in"}`}
                                style={pickNo >= 0 ? { outline: "3px solid var(--accent)", outlineOffset: "-3px" } : undefined}
                                onClick={() => (selecting ? setCardSelect({ item: i, picks: togglePick(group, picks, id) }) : openViewer(groupPhotos, pi))}
                              />
                              {pi === 0 && !selecting && (
                                <span className="absolute top-1 left-1 text-xs font-semibold px-1.5 py-0.5 rounded-full bg-black/60 text-white">Main</span>
                              )}
                              {pickNo >= 0 && (
                                <span className="absolute top-1 right-1 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white" style={{ background: "var(--accent)" }}>{pickNo + 1}</span>
                              )}
                            </div>
                          );
                        })}
                        {!selecting && (
                          <button
                            type="button"
                            onClick={() => {
                              setAddPhotoTargetGroup(i);
                              addPhotoInput.current?.click();
                            }}
                            className="aspect-square rounded-lg border-2 border-dashed flex flex-col items-center justify-center gap-1 text-xs text-[var(--text-secondary)]"
                          >
                            <Plus className="w-5 h-5" />
                            Add photo
                          </button>
                        )}
                      </div>
                      {selecting && (
                        <div className="flex flex-wrap gap-1.5 px-4 pb-2" data-testid="card-select-bar">
                          {n === 1 && <button type="button" className={pb} disabled={group[0] === picks[0]} onClick={() => cardPhotoAction(i, "main")}>Make main</button>}
                          <button type="button" className={pb} disabled={!n || picks.includes(group[0])} onClick={() => cardPhotoAction(i, "earlier")}><ChevronLeft className="w-3.5 h-3.5" />Earlier</button>
                          <button type="button" className={pb} disabled={!n || picks.includes(group[group.length - 1])} onClick={() => cardPhotoAction(i, "later")}>Later<ChevronRight className="w-3.5 h-3.5" /></button>
                          {n === 1 && <button type="button" className={pb} onClick={() => cardPhotoAction(i, "crop")}><Crop className="w-3.5 h-3.5" />Crop</button>}
                          <button type="button" className={pb} disabled={!n || n >= group.length} onClick={() => cardPhotoAction(i, "delete")} style={{ color: "var(--danger)" }}><Trash2 className="w-3.5 h-3.5" />Delete</button>
                        </div>
                      )}
                    </>
                  );
                })()}
                <div className="px-4 pb-4">
                  {/* One status per card: "Ready to list" only when the item really
                      is (same check as the Ready count); otherwise the
                      "Needs a look: ..." line at the top of the card says what to fix. */}
                  {itemReady && (
                    <div className="mb-2 rounded-lg px-2.5 py-2 text-xs" style={{ background: "var(--accent-tint)", color: "var(--accent-text)" }} data-testid="ready-box">
                      <strong>Ready to list</strong>
                    </div>
                  )}
                  <div className="mb-3 mt-2">
                    <textarea
                      className="input w-full text-[16px] font-medium mb-1 leading-snug resize-none"
                      rows={3}
                      value={result.suggestedTitle}
                      maxLength={80}
                      disabled={locked}
                      data-testid="title-box"
                      onChange={(e) => {
                        const val = e.target.value.replace(/\n/g, " ");
                        markEdited(i); setResults((prev) => prev.map((r, j) => j === i ? { ...r, suggestedTitle: val } : r));
                      }}
                    />
                    <TitleCounter title={result.suggestedTitle} className="!mt-0" />
                    {(result.mixedItems === true || result.mixedItems === "true") && (
                      <p className="text-xs mt-1 p-2 rounded-lg" data-testid="mixed-items" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)", color: "var(--warning-text)" }}>
                        <strong>Check the photos:</strong> they look like more than one item{Array.isArray(result.otherItemPhotos) && result.otherItemPhotos.length ? ` (photo ${result.otherItemPhotos.filter((n) => Number.isInteger(n)).map((n) => n + 1).join(", ")} looks different)` : ""}. {!mixedFor(i) ? "You said they're all one item." : "It won't be listed until this is fixed: remove the other item's photo, then Redo with AI."}
                        {mixedFor(i) && (
                          <span className="flex gap-2 mt-1.5">
                            <button type="button" className="btn text-sm min-h-[44px] px-3" data-testid="mixed-ok" onClick={() => { setResults((prev) => prev.map((x, j) => (j === i ? { ...x, mixedOk: true } : x))); markEdited(i); }}>They&apos;re all one item</button>
                          </span>
                        )}
                      </p>
                    )}
                    {!!result.learnedFixes?.length && (
                      <p className="text-xs mt-1" data-testid="learned-tag" style={{ color: "var(--text-tertiary)" }}>
                        <span className="px-1.5 py-0.5 rounded-full font-semibold mr-1" style={{ background: "var(--glass)", color: "var(--accent-text)" }}>Learned</span>
                        {result.learnedFixes.slice(0, 3).map((f) => `${f.field.replace("_", " ")}: ${f.from} → ${f.to}`).join(" · ")}
                      </p>
                    )}
                    {highRiskBrand(result.brand) && (
                      <label className="flex items-start gap-2 p-2 mt-1 rounded-lg text-xs min-h-[44px]" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)", color: "var(--warning-text)" }}>
                        <input type="checkbox" className="mt-0.5 w-5 h-5 flex-none" disabled={locked} checked={!!result.authenticityChecked}
                          onChange={(e) => { const v = e.target.checked; markEdited(i); setResults((prev) => prev.map((r, j) => j === i ? { ...r, authenticityChecked: v } : r)); }} />
                        <span><strong>I checked it&apos;s genuine.</strong> {highRiskBrand(result.brand)} is often faked; check the tag first.</span>
                      </label>
                    )}
                      <button
                        type="button"
                        onClick={() => setExpandedCards((prev) => ({ ...prev, [i]: !showDetails }))}
                        aria-expanded={showDetails}
                        className="w-full min-h-[44px] flex items-center justify-between gap-2 text-xs rounded-lg px-2 mt-1"
                        style={{ background: "var(--glass)", color: "var(--text-secondary)" }}
                      >
                        <span className="truncate">{showDetails ? "Hide details" : [result.brand, result.size, result.condition].filter(Boolean).join(" · ") || "Details"}</span>
                        <span className="font-semibold flex-none" style={{ color: "var(--accent-text)" }}>{showDetails ? "Done" : "Edit details"}</span>
                      </button>
                      {showDetails && (<>
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      <select
                        className="tap text-xs font-semibold rounded-full px-3 py-1.5 border appearance-none"
                        style={{ background: "var(--glass)", borderColor: "var(--glass-line)", color: "var(--text-primary)" }}
                        value={result.condition}
                        disabled={locked}
                        onChange={(e) => {
                          const val = e.target.value as Condition;
                          markEdited(i); setResults((prev) => prev.map((r, j) => j === i ? { ...r, condition: val } : r));
                        }}
                      >
                        {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <span
                        className="text-xs font-semibold rounded-full px-3 py-1.5 border"
                        style={{ background: "var(--glass)", borderColor: "var(--glass-line)", color: "var(--text-secondary)" }}
                      >
                        Calculated shipping
                      </span>
                    </div>
                    {(() => {
                      // Shipping presets: the detected type fills only the EMPTY package fields.
                      const preset = presetFor(result.itemType, result.suggestedTitle, shippingPresets);
                      const pkg = fillFromPreset(result.packageOverride, preset);
                      return (
                        <div className="mt-1.5">
                          <PackageFieldsRow
                            idPrefix={`batch-${i}`}
                            fields={pkg.fields}
                            presetLabel={pkg.filled.length ? preset?.label : null}
                            warning={weightLooksOff(pkg.fields.weightOz, preset)}
                            disabled={locked}
                            onChange={(f) => { markEdited(i); setResults((prev) => prev.map((r, j) => (j === i ? { ...r, packageOverride: f } : r))); }}
                          />
                        </div>
                      );
                    })()}
                    <div className="grid grid-cols-3 gap-1 mt-2">
                      <div>
                        <p className="text-xs text-[var(--text-tertiary)] mb-0.5">Brand</p>
                        <input
                          className="input text-xs w-full"
                          placeholder="Brand"
                          value={result.brand}
                          disabled={locked}
                          onChange={(e) => {
                            const val = e.target.value;
                            markEdited(i); setResults((prev) => prev.map((r, j) => j === i ? { ...r, brand: val } : r));
                          }}
                        />
                      </div>
                      <div>
                        <p className="text-xs text-[var(--text-tertiary)] mb-0.5">Color</p>
                        <input
                          className="input text-xs w-full"
                          placeholder="Color"
                          value={result.color}
                          disabled={locked}
                          onChange={(e) => {
                            const val = e.target.value;
                            markEdited(i); setResults((prev) => prev.map((r, j) => j === i ? { ...r, color: val } : r));
                          }}
                        />
                      </div>
                      <div>
                        <p className="text-xs text-[var(--text-tertiary)] mb-0.5">Size</p>
                        <input
                          className="input text-xs w-full"
                          placeholder="Size"
                          value={result.size}
                          disabled={locked}
                          onChange={(e) => {
                            const val = e.target.value;
                            markEdited(i); setResults((prev) => prev.map((r, j) => j === i ? { ...r, size: val, sizeChecked: !!val.trim() } : r));
                          }}
                        />
                      </div>
                    </div>
                    <div className="mt-2">
                      <p className="text-xs text-[var(--text-tertiary)] mb-0.5">SKU (optional — alphanumeric only)</p>
                      {(() => {
                        const card = cardPhotoOf(groups[i], cardPosRef.current, skuCardInfo);
                        const info = card !== undefined ? skuCardInfo[card] : undefined;
                        const cardUrl = card !== undefined ? photos[card]?.previewUrl || photos[card]?.url : undefined;
                        // No card read for this item: the next number in the run, from its
                        // neighbours (one tap to use; never filled in by itself).
                        const suggest = info?.expected && customSkus[i] && info.expected !== customSkus[i]
                          ? info.expected
                          : skuSuggestFor(i);
                        const shift = skuShift?.at === i && skuShift.items.length ? skuShift.items : null;
                        return (
                          <>
                            <div className="flex items-center gap-2">
                              {cardUrl && (
                                <button type="button" className="shrink-0" onClick={() => setSkuCardOpen((v) => (v === i ? null : i))} aria-label="Show the SKU photo" data-testid="sku-card-thumb">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={cardUrl} alt="SKU photo" className="w-9 h-9 rounded object-cover" onError={(e) => fallbackToServerCopy(photos[card!]?.url)(e)} />
                                </button>
                              )}
                              <input
                                className="input text-xs w-full"
                                placeholder="e.g. HDSHIRT001"
                                inputMode="numeric"
                                value={customSkus[i] ?? ""}
                                disabled={locked}
                                onChange={(e) => {
                                  const val = e.target.value.replace(/[^a-zA-Z0-9]/g, "").slice(0, 50);
                                  markEdited(i); touchField(i, "sku"); setCustomSkus((prev) => ({ ...prev, [i]: val }));
                                }}
                                onBlur={(e) => {
                                  // One misread usually puts every later card off by one: offer to shift them.
                                  const items = shiftFrom(groups.map((_, k) => customSkus[k]), i, e.target.value).filter((x) => !listedRef.current[x.group] && customSkus[x.group]);
                                  setSkuShift(items.length ? { at: i, items } : null);
                                  void askSkuLive(i, e.target.value);
                                }}
                                data-testid="sku-input"
                              />
                            </div>
                            {skuCardOpen === i && cardUrl && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={cardUrl} alt="SKU photo, full size" className="mt-2 w-full rounded-lg" onClick={() => setSkuCardOpen(null)} onError={(e) => fallbackToServerCopy(photos[card!]?.url)(e)} />
                            )}
                            {info?.changed && info.read !== (customSkus[i] ?? "") && (
                              <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }} data-testid="sku-fixed">Card read as {info.read || "?"}, fixed to fit the run.</p>
                            )}
                            {suggest && !locked && (
                              <button type="button" className="tap text-xs font-semibold mt-1 underline" style={{ color: "var(--accent-text)" }} data-testid="sku-suggest"
                                onClick={async () => {
                                  // Asked before it's saved: a number on another live item needs the seller's yes.
                                  if (!(await askSkuLive(i, suggest))) return;
                                  markEdited(i); touchField(i, "sku"); setCustomSkus((prev) => ({ ...prev, [i]: suggest })); setSkuNotes((n) => { const c = { ...n }; delete c[i]; return c; });
                                }}>
                                {customSkus[i] ? `Use ${suggest}` : `SKU ${suggest}? Tap to use it`}
                              </button>
                            )}
                            {shift && !locked && (
                              <button type="button" className="tap text-xs font-semibold mt-1 underline block" style={{ color: "var(--accent-text)" }} data-testid="sku-shift"
                                onClick={() => {
                                  setCustomSkus((prev) => { const next = { ...prev }; for (const x of shift) next[x.group] = x.to; return next; });
                                  for (const x of shift) { markEdited(x.group); touchField(x.group, "sku"); }
                                  setSkuShift(null);
                                }}>
                                Shift the next {shift.length} to {shift[0].to}{shift.length > 1 ? `–${shift[shift.length - 1].to}` : ""}
                              </button>
                            )}
                          </>
                        );
                      })()}
                    </div>
                    {storeCategories.length > 0 && (
                      <div className="mt-2 relative">
                        <p className="text-xs text-[var(--text-tertiary)] mb-0.5">Store category</p>
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => setStoreCategoryPickerOpen((prev) => (prev === i ? null : i))}
                          className="tap text-xs font-semibold rounded-lg px-3 py-1.5 border w-full text-left truncate"
                          style={
                            storeCategoryChoice[i]
                              ? { background: "var(--accent-tint)", borderColor: "var(--accent)", color: "var(--accent-text)" }
                              : { background: "var(--glass)", borderColor: "var(--glass-line)", color: "var(--text-secondary)" }
                          }
                        >
                          {storeCategoryChoice[i]?.path ?? "No store category — tap to pick"}
                        </button>
                        {storeIssue && (
                          <p className="text-xs mt-0.5" style={{ color: "var(--danger)" }} role="alert">{storeIssue}</p>
                        )}
                        {storeCategoryPickerOpen === i && (
                          <>
                            <div className="fixed inset-0 z-10" onClick={() => setStoreCategoryPickerOpen(null)} />
                            <div
                              className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto card p-1"
                              style={{ background: "var(--bg-surface)" }}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  markEdited(i); touchField(i, "storeCategory"); setStoreCategoryChoice((prev) => ({ ...prev, [i]: null }));
                                  setStoreCategoryPickerOpen(null);
                                }}
                                className="tap w-full text-left text-xs px-2 py-1.5 rounded"
                              >
                                — None —
                              </button>
                              {storeCategories.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => {
                                    markEdited(i); touchField(i, "storeCategory"); setStoreCategoryChoice((prev) => ({ ...prev, [i]: c }));
                                    setStoreCategoryPickerOpen(null);
                                  }}
                                  className="tap w-full text-left text-xs px-2 py-1.5 rounded truncate"
                                  style={
                                    storeCategoryChoice[i]?.id === c.id
                                      ? { background: "var(--accent-tint)", color: "var(--accent-text)" }
                                      : undefined
                                  }
                                >
                                  {c.path}
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                    <textarea
                      className="input w-full text-xs mt-1"
                      rows={2}
                      placeholder="Flaws (e.g. small stain on sleeve)"
                      value={result.flaws}
                      disabled={locked}
                      onChange={(e) => {
                        const val = e.target.value;
                        markEdited(i); setResults((prev) => prev.map((r, j) => j === i ? { ...r, flaws: val } : r));
                      }}
                    />
                      </>)}
                  </div>

                  {showDetails && ((result.itemSpecifics || result.aspectDefs?.length) ? (
                    <SpecificsEditor
                      aspects={result.itemSpecifics ?? {}}
                      defs={result.aspectDefs ?? null}
                      categoryId={result.categoryId ?? null}
                      categoryPath={result.categoryPath ?? null}
                      categoryNeedsReview={result.categoryNeedsReview}
                      issues={result.issues}
                      onCategoryChange={(r) => {
                        markEdited(i);
                        setListFieldErrors((prev) => ({ ...prev, [i]: [] }));
                        setResults((prev) => prev.map((x, j) => (j === i ? { ...x, categoryId: r.categoryId, categoryPath: r.categoryPath, categoryNeedsReview: false, itemSpecifics: r.aspects, missingRequired: r.missingRequired, aspectDefs: r.defs, issues: r.issues } : x)));
                      }}
                      title={result.suggestedTitle}
                      itemType={result.itemType}
                      disabled={locked}
                      highlight={listFieldErrors[i]}
                      onMeta={(m) => setResults((prev) => prev.map((r, j) => {
                        if (j !== i) return r;
                        const inv = (m.invalid ?? []).map((x) => `${x.name}=${x.value}`).join("|");
                        const had = (r.invalidSpecifics ?? []).map((x) => `${x.name}=${x.value}`).join("|");
                        if ((r.missingRequired ?? []).join("|") === m.missingRequired.join("|") && inv === had) return r;
                        return { ...r, missingRequired: m.missingRequired, invalidSpecifics: m.invalid };
                      }))}
                      onChange={(aspects, meta) => {
                        markEdited(i);
                        const change = (r: AiResult): AiResult => ({ ...r, itemSpecifics: aspects, missingRequired: meta.missingRequired, categoryId: meta.categoryId ?? r.categoryId });
                        if (meta.auto && results[i]) carryFix(i, results[i], change(results[i]));
                        setResults((prev) => prev.map((r, j) => (j === i ? change(r) : r)));
                      }}
                    />
                  ) : null)}

                  {showDetails && <StoreIntroHint className="mb-2" />}

                  <PriceFloorFields
                    idPrefix={`batch-${i}`}
                    className="mb-1"
                    price={priceTextFor(i, suggestion)}
                    floor={floorTextFor(i, suggestion)}
                    onPriceChange={(v) => { markEdited(i); setCustomPrices((prev) => ({ ...prev, [i]: v })); }}
                    onFloorChange={(v) => { markEdited(i); setCustomFloors((prev) => ({ ...prev, [i]: v })); }}
                    suggestedPrice={suggestion.suggestedPrice > 0 ? suggestion.suggestedPrice : null}
                    suggestedFloor={floorFromPercent(suggestion.suggestedPrice > 0 ? suggestion.suggestedPrice : null, floorPercentFor(speed, result.itemType)) ?? defaultFloorFor(suggestion.suggestedPrice, suggestion.floorPrice)}
                    floorFollows={customFloors[i] === undefined}
                    disabled={locked}
                  />
                  {priceIsGuess && !locked && (
                    <button type="button" className="btn text-sm min-h-[44px] mb-2" onClick={() => confirmPrice(i)} data-testid="price-is-right">
                      <Check className="w-4 h-4" /> ${priceTextFor(i, suggestion)} is right
                    </button>
                  )}
                  <div className="flex items-baseline gap-2 mb-2 flex-wrap">
                    {(suggestion as AutopilotPrice).priceSourceLabel && (
                      <p className="text-xs text-[var(--text-tertiary)]" data-testid="price-source">{(suggestion as AutopilotPrice).priceSourceLabel} · lowest offer {floorPercentFor(speed, result.itemType)}%</p>
                    )}
                    {(suggestion as AutopilotPrice).priceWarning && (
                      <p className="text-xs" style={{ color: "var(--warning-text)" }} data-testid="price-warning">{(suggestion as AutopilotPrice).priceWarning}</p>
                    )}
                    {!pricingAttempted && (
                      <p className="text-xs text-[var(--text-tertiary)] flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        fetching live prices...
                      </p>
                    )}
                    {pricingNoData && (
                      <>
                        <p className="text-xs text-[var(--text-tertiary)]">est.</p>
                        <button
                          onClick={() => handleRetryPricing(i)}
                          disabled={retryingPricing[i]}
                          className="flex items-center gap-1 text-xs text-accent ml-1"
                        >
                          {retryingPricing[i] ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RotateCw className="w-3 h-3" />
                          )}
                          {retryingPricing[i] ? "Fetching..." : "Retry price"}
                        </button>
                      </>
                    )}
                  </div>

                    {showDetails && (<>
                  {speed.costTracking === "per_item" && (
                  <div className="mb-3">
                    <label className="text-xs text-[var(--text-secondary)] mb-1 block">
                      Cost (what you paid) — optional
                    </label>
                    <CurrencyInput
                      value={costs[i] ?? ""}
                      onChange={(v) => { setCosts((prev) => ({ ...prev, [i]: v })); markEdited(i); }}
                      placeholder="0.00"
                      aria-label="What you paid"
                    />
                  </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 mb-3">
                    <MiniStat label="Similar listings" value={pricingReady ? `$${suggestion.avgSold}` : "—"} />
                    <MiniStat
                      label="Active range"
                      value={pricingReady ? `$${suggestion.activeRangeLow}–${suggestion.activeRangeHigh}` : "—"}
                    />
                    <MiniStat
                      label="Sell odds"
                      value={suggestion.sellOdds}
                      highlight={suggestion.sellOdds === "High"}
                    />
                  </div>
                    </>)}

                  {result.historyHint && (
                    <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }} data-testid="history-hint">{result.historyHint}</p>
                  )}
                  {status === "error" && (
                    <p className="text-xs mb-2" style={{ color: "var(--danger)" }}>
                      {saveErrors[i] || "Could not save draft. Try again."}
                    </p>
                  )}
                  {dupMatches[i]?.length && !dupDismissed[i] ? (
                    <div className="text-xs mb-2 flex flex-wrap items-center gap-2 rounded-lg p-2" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }} data-testid="dup-warning">
                      <span>{duplicateMessage(dupMatches[i][0])}</span>
                      <a className="underline" href={`/drafts/${dupMatches[i][0].id}`} target="_blank" rel="noreferrer">View</a>
                      <button type="button" className="underline font-medium" onClick={() => { setDupDismissed((p) => ({ ...p, [i]: true })); setListErrors((p) => { const n = { ...p }; delete n[i]; return n; }); }}>
                        List anyway
                      </button>
                    </div>
                  ) : null}
                  {skuNotes[i] && !customSkus[i] && (
                    <div className="mb-2">
                      <p className="text-xs" style={{ color: "var(--warning-text, var(--danger))" }} data-testid="sku-note">{skuNotes[i]}</p>
                      <button type="button" className="tap text-xs font-semibold underline" style={{ color: "var(--accent-text)" }} onClick={() => void takeNextFreeSku(i)} data-testid="sku-next-free">Use the next free number</button>
                    </div>
                  )}
                  {photoUploadWarnings[i] && (
                    <div className="text-xs mb-2 flex items-center gap-2" style={{ color: "var(--danger)" }}>
                      {photoUploadWarnings[i]}
                      <button
                        type="button"
                        className="underline font-medium whitespace-nowrap"
                        onClick={() => void handleSaveDraft(i)}
                        disabled={status === "saving" || listingAll}
                      >
                        Retry uploads
                      </button>
                    </div>
                  )}
                  {listStatus[i] === "error" && listErrors[i] && (
                    <p className="text-xs mb-2" style={{ color: "var(--danger)" }}>
                      {listErrors[i]}
                      {needsEbayConnect && (
                        <a href="/api/ebay/connect" className="underline ml-2 font-medium">Connect eBay →</a>
                      )}
                      {needsEbayReconnect && (
                        <a href="/api/ebay/connect" className="underline ml-2 font-medium">Reconnect eBay →</a>
                      )}
                    </p>
                  )}
                  {checkStatus[i] && (
                    <p className="text-xs mb-2" role="status" style={{ color: checkStatus[i].state === "error" ? "var(--danger)" : checkStatus[i].state === "ok" ? "var(--success)" : "var(--text-secondary)" }}>
                      {checkStatus[i].state === "checking" ? "Checking with eBay (nothing is listed)…" : checkStatus[i].message}
                    </p>
                  )}
                  {heldInOrder[i] && (
                    <p className="text-xs mb-2 font-medium" role="status">
                      Approved · lists after SKU {heldInOrder[i]} (keeps your store in SKU order).{" "}
                      <button type="button" className="underline" onClick={() => listNowAnyway(i)}>List now anyway</button>
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      onClick={() => listInTurn(i)}
                      disabled={listStatus[i] === "saving" || listStatus[i] === "listing" || listingAll}
                      className="btn btn-primary flex-1 min-h-[48px]"
                    >
                      {(listStatus[i] === "saving" || listStatus[i] === "listing") ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      {listStatus[i] === "saving" ? "Saving..." : listStatus[i] === "listing" ? "Listing..." : "List"}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCheckWithEbay(i)}
                    disabled={locked || listingAll || checkStatus[i]?.state === "checking"}
                    className="w-full mt-1 min-h-[44px] text-xs underline-offset-2 hover:underline flex items-center justify-center gap-1"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {checkStatus[i]?.state === "checking" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    Check with eBay first (nothing is listed)
                  </button>
                </div>
              </div>
            );
          })()))}
          </div>
        </div>
      )}
      <PhotoViewer photos={viewer?.photos ?? []} index={viewer ? viewer.index : null} onClose={() => setViewer(null)} />
      {step === "results" && (
        <ReviewQueue
          open={queueOpen && editSheet === null}
          startAt={reviewAt}
          checkWithEbay={ebayCheckDraft}
          eraPrice={fetchEraPrice}
          items={queueOpen ? reviewNow : []}
          decisions={queueDecisions}
          onDecide={(draftId, d) => setQueueDecisions((prev) => {
            const next = { ...prev };
            if (d) next[draftId] = d; else delete next[draftId];
            return next;
          })}
          onSavePrice={async (draftId, price, floor, floorTyped) => {
            const i = queueIndexOf(draftId);
            if (i < 0) return "This item isn't in the batch any more.";
            setCustomPrices((prev) => ({ ...prev, [i]: moneyText(price) }));
            // A floor that only moved with the price keeps following it.
            if (floorTyped) setCustomFloors((prev) => ({ ...prev, [i]: floor == null ? "" : moneyText(floor) }));
            markEdited(i);
            return null;
          }}
          onSaveSku={async (draftId, sku) => {
            const i = queueIndexOf(draftId);
            return i < 0 ? "This item isn't in the batch any more." : saveSkuAt(i, sku);
          }}
          onAnswer={async (draftId, key, value) => {
            const i = queueIndexOf(draftId);
            return i < 0 ? "This item isn't in the batch any more." : answerQuick(i, key, value);
          }}
          listing={listingAll}
          hasList
          pending={pendingReads}
          unread={results.filter((r) => r?.error).length}
          creditWaiting={creditWaiting}
          onListAll={(ids, scheduleAt) => {
            const idx = ids.map(queueIndexOf).filter((i) => i >= 0);
            setQueueOpen(false);
            if (idx.length) void handleListAllOnEbay(false, idx, scheduleAt);
          }}
          onSetCover={(draftId, k) => {
            // Swaps photo k with the main photo (a second tap on Undo swaps back).
            const i = queueIndexOf(draftId);
            if (i < 0 || groups[i]?.[k] === undefined || k === 0) return;
            coverChosen.current.add(i);
            setGroups((prev) => prev.map((g, gi) => {
              if (gi !== i) return g;
              const n = [...g];
              [n[0], n[k]] = [n[k], n[0]];
              return n;
            }));
            markEdited(i);
          }}
          onSaveTitle={async (draftId, title) => {
            const i = queueIndexOf(draftId);
            if (i < 0) return "This item isn't in the batch any more.";
            setResults((prev) => prev.map((r, j) => (j === i ? { ...r, suggestedTitle: title } : r)));
            setTitleEdit(null); // the list row's own box would show the older title
            markEdited(i);
            return null;
          }}
          onSaveFacts={saveFactsFor}
          onFixField={fixField}
          onProblemAction={problemAction}
          onListOne={(draftId) => {
            const i = queueIndexOf(draftId);
            if (i < 0) return;
            setListStatus((prev) => { const n = { ...prev }; delete n[i]; return n; });
            setListErrors((prev) => { const n = { ...prev }; delete n[i]; return n; });
            setListWanted(i);
          }}
          onEdit={(draftId) => {
            const i = queueIndexOf(draftId);
            if (i < 0) return;
            setExpandedCards((prev) => ({ ...prev, [i]: true }));
            openCard(i);
            setReviewAt(draftId);
            setEditSheet(i);
          }}
          onClose={() => { setQueueOpen(false); setEditSheet(null); setReviewAt(null); }}
        />
      )}
      {backToReview && !queueOpen && step === "results" && (
        <button
          type="button"
          className="btn btn-primary fixed left-1/2 -translate-x-1/2 bottom-[calc(20px+env(safe-area-inset-bottom))] shadow-lg min-h-[48px] px-5"
          style={{ zIndex: 40 }}
          onClick={() => { setBackToReview(false); setReviewAt(null); setQueueOpen(true); }}
        >
          <Layers className="w-4 h-4" /> Back to review
        </button>
      )}
    </main>
  );
}

/** What a tap in the review was for (data-lf-tap on the card's parts). */
function tapKindOf(el: Element | null): TapKind {
  const k = el?.closest?.("[data-lf-tap]")?.getAttribute("data-lf-tap");
  return isTapKind(k) ? k : "other";
}

/** Ticks once a second by itself, so the big page doesn't redraw. */
function AutoListCountdown({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return <>{countdown(at - now)}</>;
}

function MiniStat({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div
      className="rounded-md p-2 text-center"
      style={{ background: highlight ? "color-mix(in srgb, var(--success) 14%, var(--bg-page))" : "var(--bg-page)" }}
    >
      <p
        className="text-xs"
        style={{ color: highlight ? "var(--success)" : "var(--text-secondary)" }}
      >
        {label}
      </p>
      <p
        className="text-sm font-medium"
        style={{ color: highlight ? "var(--success)" : "var(--text-primary)" }}
      >
        {value}
      </p>
    </div>
  );
}


function BackgroundHandoff({ label, note, busy, onClick }: { label: string; note: string; busy: string | null; onClick: () => void }) {
  return (
    <div className="mt-3 flex flex-col gap-1">
      <button type="button" onClick={onClick} className="btn w-full" disabled={!!busy}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
        {label}
      </button>
      <p className="text-xs text-center" style={{ color: "var(--text-secondary)" }} role="status" aria-live="polite">
        {busy ?? `${note} Once it's handed off you can close the app — we'll keep working.`}
      </p>
    </div>
  );
}
