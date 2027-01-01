// Pass A vision + enrichment for one item, shared by POST /api/analyze-batch
// (in-browser flow) and the background queue worker (Volume Phase 3).
import { tagPhotoNumbers } from "@/lib/quick-facts";
import { visionModel, escalationModel } from "@/lib/ai-models";
import { tagEvidence } from "@/lib/listing-enrich";
import { applyLearnedFixes, type Correction } from "@/lib/learned-fixes";
import type { HistoryLookup } from "@/lib/seller-history";
import type { TeeChart } from "@/lib/size-chart";
import { openAIPost } from "@/lib/openai-request";
import { ITEM_VISION_PROMPT as PROMPT } from "@/lib/vision-prompt";
import { enrichVisionResult } from "@/lib/listing-enrich";
import { withBackoff } from "@/lib/backoff";
import { askRare, withRare } from "@/lib/rare-check-server";
import { mergeReread, rereadPhotos, rereadReason, settleFromClues, sizeRereadOn, SIZE_REREAD_PROMPT } from "@/lib/size-reread";
import { ALL_HIGH_UP_TO, MAX_ANALYSIS_PHOTOS, planDetail, TAG_FINDER_PROMPT, type Detail, type TagFinderAnswer } from "@/lib/photo-plan";

export type InImage = { data?: string; mediaType?: string; url?: string };

// Only our own uploaded photos (Supabase storage) are passed to OpenAI by URL.
export function isOwnPhotoUrl(u: string): boolean {
  try {
    const url = new URL(u);
    const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://invalid.local");
    // Public photos, or short-lived signed links to private draft photos
    // (src/lib/private-photos-server.ts).
    return url.protocol === "https:" && url.host === base.host &&
      (url.pathname.startsWith("/storage/v1/object/public/") || url.pathname.startsWith("/storage/v1/object/sign/photos-private/"));
  } catch {
    return false;
  }
}

/** OpenAI image part: an uploaded photo by URL (no request-size limit), else inline data. */
export function imagePart(img: InImage, detail: Detail) {
  const url = img.url && isOwnPhotoUrl(img.url) ? img.url : `data:${img.mediaType ?? "image/jpeg"};base64,${img.data ?? ""}`;
  return { type: "image_url" as const, image_url: { url, detail } };
}

/**
 * The pre-read tag finder (a cheap low-detail call that says which photos
 * show tags). Dec 2026: back ON by default -- without it only the first two
 * and last three photos were read at full detail, so a label in the middle
 * (photo 5 of 10 on Sel's M-65 jacket) was too blurry to read and the title
 * lost the model, size and era. AI_TAG_FINDER=0 turns it off (faster).
 */
export function tagFinderOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.AI_TAG_FINDER?.trim() !== "0";
}

/** Cheap low-detail pass: which photo is the front, which show tags/tape. */
async function findTags(apiKey: string, images: InImage[]): Promise<TagFinderAnswer | null> {
  try {
    const data = (await withBackoff(() => openAIPost(apiKey, {
      model: visionModel(),
      max_tokens: 100,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: [{ type: "text", text: TAG_FINDER_PROMPT }, ...images.map((img) => imagePart(img, "low"))] }],
    }), 2)) as { choices?: { message?: { content?: string } }[] };
    return JSON.parse(data.choices?.[0]?.message?.content ?? "{}") as TagFinderAnswer;
  } catch {
    return null; // fall back to the front + last-shots heuristic
  }
}

/**
 * Pass A (vision) over EVERY photo of the item: front and tag/tape shots
 * at full detail, the rest at low detail (Volume Phase 1). Rate limits are
 * retried with backoff (src/lib/backoff.ts).
 */
export async function analyzeGroup(apiKey: string, imagesIn: InImage[], timings: Record<string, number>, opts: { model?: string; extraPrompt?: string } = {}) {
  const images = imagesIn.slice(0, MAX_ANALYSIS_PHOTOS);
  let t = Date.now();
  // Over 6 photos, a cheap "where are the tags?" call picks which photos go
  // at full detail (tags can be anywhere). If it fails, or AI_TAG_FINDER=0,
  // the front shots and the last shots go at full detail.
  const finder = images.length > ALL_HIGH_UP_TO && tagFinderOn() ? await findTags(apiKey, images) : null;
  timings.tagFinderMs = Date.now() - t;
  const plan = planDetail(images.length, finder);
  const content = images.flatMap((img, i) => [
    { type: "text" as const, text: `Photo ${i}${plan[i] === "high" ? " (full detail)" : ""}:` },
    imagePart(img, plan[i]),
  ]);
  t = Date.now();
  const data = (await withBackoff(() => openAIPost(apiKey, {
    model: opts.model ?? visionModel(),
    max_tokens: 2000,
    response_format: { type: "json_object" },
    messages: [{ role: "user", content: [{ type: "text", text: PROMPT + (opts.extraPrompt ?? "") }, ...content] }],
  }), 3)) as { choices?: { message?: { content?: string } }[] };
  timings.visionMs = Date.now() - t;
  timings.photos = images.length;
  timings.highDetail = plan.filter((d) => d === "high").length;
  const rawText = data.choices?.[0]?.message?.content ?? "";
  const answer = JSON.parse(rawText.replace(/```json|```/g, "").trim());
  // The review card shows the tag photo beside brand and size: when the read
  // didn't say which one it is, use the tag finder's (never a tape shot).
  if (answer && typeof answer === "object" && !tagPhotoNumbers(answer.tagPhotos, images.length).length) {
    const tape = new Set(Array.isArray(answer.tapePhotos) ? answer.tapePhotos : []);
    answer.tagPhotos = tagPhotoNumbers(finder?.tags, images.length).filter((k) => !tape.has(k));
  }
  return settleSize(apiKey, images, answer, finder, timings, opts.model);
}
/**
 * Size from the tag, checked (Dec 18, 2026: faded "2XL" read as XL). The
 * tag's chest range / size codes settle it for free; when a tag was seen but
 * the size is still unsure, one small call re-reads just the size-tag photo.
 * Any failure keeps the main read.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw vision JSON
async function settleSize(apiKey: string, images: InImage[], v: any, finder: TagFinderAnswer | null, timings: Record<string, number>, model?: string) {
  if (!v || typeof v !== "object") return v;
  const settled = settleFromClues(v);
  const why = rereadReason(settled);
  if (!why || !sizeRereadOn()) return settled;
  const photos = rereadPhotos(settled, images.length, finder?.tags);
  if (!photos.length) return settled;
  const t = Date.now();
  try {
    const data = (await withBackoff(() => openAIPost(apiKey, {
      model: model ?? visionModel(),
      max_tokens: 300,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: [{ type: "text", text: SIZE_REREAD_PROMPT }, ...photos.map((i) => imagePart(images[i], "high"))] }],
    }), 2)) as { choices?: { message?: { content?: string } }[] };
    const answer = JSON.parse(data.choices?.[0]?.message?.content ?? "{}");
    timings.sizeRereadMs = Date.now() - t;
    return mergeReread(settled, answer);
  } catch {
    timings.sizeRereadFailed = 1;
    return settled;
  }
}


/**
 * Why an item is "hard" (worth a second look by a stronger model): brand or
 * size not read from a tag, or it looks vintage (where details = money).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw vision JSON
export function hardItemReasons(v: any): string[] {
  if (!v || typeof v !== "object") return [];
  const ev = tagEvidence(v);
  const reasons: string[] = [];
  const brand = typeof v.brand === "string" ? v.brand.trim() : "";
  if (!ev.brandFromTag && !/^unbranded$/i.test(brand)) reasons.push("brand not from a tag");
  if (!ev.sizeFromTag) reasons.push("size not from a tag");
  const vintage = (typeof v.vintage === "string" && /^yes$/i.test(v.vintage.trim())) || (typeof v.era === "string" && v.era.trim() !== "") || !!ev.dateCode;
  if (vintage) reasons.push("vintage");
  return reasons;
}

/**
 * Pass A, escalated: the normal model first; when AI_ESCALATION_MODEL is set
 * (off by default) and the item is hard (see hardItemReasons), the stronger
 * model reads the same photos and its answer is used. Any failure of the
 * second pass keeps the first answer.
 */
export async function analyzeGroupSmart(apiKey: string, images: InImage[], timings: Record<string, number>, extraPrompt = "") {
  // Speed plan P1-3 routing: with AI_FAST_VISION_MODEL set, easy items are
  // read by the faster/cheaper model only; a hard item (brand/size not read
  // from a tag, vintage) is read again by the normal model (or the
  // escalation model). Unset (default) = exactly as before.
  const fast = fastVisionModel();
  const first = await analyzeGroup(apiKey, images, timings, fast ? { model: fast, extraPrompt } : { extraPrompt });
  if (fast) timings.fastModel = 1;
  const strong = escalationModel() ?? (fast ? visionModel() : null);
  if (!strong || (!fast && images.length < 2)) return first;
  if (!hardItemReasons(first).length) return first;
  const t = Date.now();
  try {
    const second = await analyzeGroup(apiKey, images, {}, { model: strong, extraPrompt });
    timings.escalated = 1;
    timings.escalationMs = Date.now() - t;
    return second;
  } catch {
    timings.escalationFailed = 1;
    return first;
  }
}

/** Faster first-pass model (speed plan P1-3). null = off (default). */
export function fastVisionModel(env: Record<string, string | undefined> = process.env): string | null {
  const m = env.AI_FAST_VISION_MODEL?.trim();
  if (!m || !/^[a-z0-9][a-z0-9.\-:]{1,60}$/i.test(m)) return null;
  return m === visionModel() ? null : m;
}

type RunWithEbay = (<T>(fn: () => Promise<T>) => Promise<T>) | null;

/** Vision pass + Pass B enrichment, with per-stage timings. Throws on failure. */
export async function analyzeAndEnrich(apiKey: string, images: InImage[], runWithEbay: RunWithEbay, rules: Correction[] = [], history: HistoryLookup | null = null, extraPrompt = "", teeChart: TeeChart | null = null) {
  const timings: Record<string, number> = {};
  const result = await analyzeGroupSmart(apiKey, images, timings, extraPrompt);
  const t = Date.now();
  const rareP = askRare(apiKey, result, rarePhoto(result, images));
  const enriched = applyLearnedFixes(await enrichVisionResult(apiKey, result, runWithEbay, history, teeChart), rules);
  timings.enrichMs = Date.now() - t;
  return { enriched: await withRare(enriched, rareP, timings), timings };
}

/** The one photo the "could this be rare?" look gets: the best side of the item (rare-check-server.ts). */
export function rarePhoto(vision: unknown, images: InImage[]) {
  const k = Number((vision as { coverPhoto?: unknown } | null)?.coverPhoto);
  const img = images[Number.isInteger(k) && k >= 0 && k < images.length ? k : 0];
  return img ? imagePart(img, "low") : null;
}
