// AI photo grouping for one chunk of photos, shared by POST /api/group-photos
// (in-browser flow) and the background queue worker (Volume Phase 3).
import { openAIPost } from "@/lib/openai-request";
import { visionModel } from "@/lib/ai-models";
import { checkGrouping, repairGroups, groupsFromStarts } from "@/lib/grouping-repair";

const MAX_ATTEMPTS = 3;
const RATE_LIMIT_DELAY_MS = 15000;
const RETRY_DELAY_MS = 2000;

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type GroupImagePart = { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } };

export interface GroupChunkResult {
  groups: number[][];
  retried?: boolean;
  repairs?: { autoPlaced: { photo: number; group: number }[]; duplicatesRemoved: number[]; unusable: boolean };
}

export type PhotoKind = "full" | "closeup" | "tag" | "tape" | "lining" | "other";

export interface LookChunkResult {
  /** Positions (0-based) that start a new item. Position 0 always does. */
  starts: number[];
  /** Positions where the AI wasn't sure whether a new item starts. */
  unsure: number[];
  kinds: PhotoKind[];
}

const KINDS: PhotoKind[] = ["full", "closeup", "tag", "tape", "lining", "other"];

/**
 * "Split by look" for a stretch with NO SKU photos (Dec 14, 2026; advisor):
 * items here can start with a lining or tag close-up, so "a front shot
 * starts an item" is wrong. The first `context` photos are the end of the
 * previous part (already decided): they're shown only so the AI can tell
 * whether the next photos are the same garment.
 */
export function lookSplitPrompt(n: number, context: number): string {
  const ctx = context > 0
    ? `Photos 0 to ${context - 1} are the LAST photos of the item before this part (already grouped). Use them only to decide whether photo ${context} is still that same garment.\n`
    : "";
  return `A reseller photographed several garments one after another, with NO divider photos between them. The ${n} photos are in shooting order, indexed 0 to ${n - 1}.
${ctx}
Rules:
- One garment's photos are all together, in a row. Each garment usually has 6 to 15 photos.
- A garment's photos include full views (front, back), close-ups (lining, pocket, zipper, buttons, collar, stitching, flaws), brand/size/care tags, and a tape-measure shot. They can come in ANY order: a garment can start with a lining or tag close-up, not only with a full front view.
- Close-ups and tags belong to the garment whose full views they match, whether they come before or after those full views.
- Two garments can look alike (for example two brown leather jackets). Compare: exact colour shade, leather grain and shine, collar shape, buttons or zips and hardware colour, pockets, lining colour or pattern, brand label, and the background or surface.
- A new garment starts where the garment changes. Do not start a new garment just because the view changes from close-up to full.

For EVERY photo index from 0 to ${n - 1} (${n} entries, in order, none skipped) say:
- startsNewItem: true if this photo is a different garment from the photo before it. Photo 0 is always true.
- sure: false if you can't tell whether it's the same garment as the photo before it.
- kind: full | closeup | tag | tape | lining | other.`;
}

/** Per-photo "new garment?" answers for a no-marker stretch. */
export async function lookSplitCore(apiKey: string, parts: GroupImagePart[], context: number): Promise<LookChunkResult> {
  const n = parts.length;
  const ctx = Math.max(0, Math.min(context, n - 1));
  const content = [
    { type: "text" as const, text: lookSplitPrompt(n, ctx) },
    ...parts.flatMap((part, i) => [{ type: "text" as const, text: `Photo index ${i}:` }, part]),
  ];
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["photos"],
    properties: {
      photos: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["index", "startsNewItem", "sure", "kind"],
          properties: {
            index: { type: "integer" },
            startsNewItem: { type: "boolean" },
            sure: { type: "boolean" },
            kind: { type: "string", enum: KINDS },
          },
        },
      },
    },
  };
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const data = (await openAIPost(apiKey, {
        model: visionModel(),
        max_tokens: 4000,
        response_format: { type: "json_schema", json_schema: { name: "look_split", strict: true, schema } },
        messages: [{ role: "user", content }],
      })) as { choices?: { message?: { content?: string } }[] };
      const parsed = JSON.parse((data.choices?.[0]?.message?.content ?? "").replace(/```json|```/g, "").trim()) as { photos?: unknown };
      return parseLookAnswer(parsed.photos, n);
    } catch (err) {
      lastError = (err as Error).message;
      const isRateLimit = (err as { isRateLimit?: boolean }).isRateLimit;
      if (attempt < MAX_ATTEMPTS) await delay(isRateLimit ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS * attempt);
    }
  }
  throw new Error(`Request failed after ${MAX_ATTEMPTS} attempts: ${lastError}`);
}

/** Tolerant reading of the per-photo answer (missing photo = same garment, unsure). */
export function parseLookAnswer(photos: unknown, n: number): LookChunkResult {
  const byIndex = new Map<number, { startsNewItem?: unknown; sure?: unknown; kind?: unknown }>();
  if (Array.isArray(photos)) {
    for (const p of photos) {
      const i = (p as { index?: unknown })?.index;
      if (Number.isInteger(i) && (i as number) >= 0 && (i as number) < n && !byIndex.has(i as number)) byIndex.set(i as number, p as never);
    }
  }
  const starts: number[] = [0];
  const unsure: number[] = [];
  const kinds: PhotoKind[] = [];
  for (let i = 0; i < n; i++) {
    const a = byIndex.get(i);
    kinds.push(KINDS.includes(a?.kind as PhotoKind) ? (a!.kind as PhotoKind) : "other");
    if (i === 0) continue;
    if (!a) { unsure.push(i); continue; }
    if (a.startsNewItem === true) starts.push(i);
    if (a.sure === false) unsure.push(i);
  }
  return { starts, unsure, kinds };
}

/** Groups `parts` (in shooting order) into items. Throws if the AI can't be reached. */
export async function groupPhotosCore(apiKey: string, parts: GroupImagePart[]): Promise<GroupChunkResult> {
  const n = parts.length;
  const imageContent = parts.flatMap((part, i) => [
    { type: "text" as const, text: `Photo index ${i}:` },
    part,
  ]);

  const prompt = `You are helping a reseller organize a batch of clothing
photos taken in order. The photos were taken item by item: a clear, full
front-view shot of a garment marks the START of a new item. Photos that
follow it (measurements laid flat with a tape measure, close-ups of flaws,
back views, tag close-ups, etc.) belong to that same item, until the next
clear front-view shot appears.

There are ${n} photos, indexed 0 to ${n - 1} in the
order shown above.

Group them into items. Respond with a JSON object like:

{
  "groups": [[0,1,2],[3,4],[5,6,7,8]]
}

Each inner array lists the photo indices belonging to one item, in
ascending order. Every index from 0 to ${n - 1} must appear
in exactly one group -- do not skip any photo, even a blurry or
close-up one (it belongs to the item before it). Order the groups by the
index of their first photo.`;

  // Strict retry: one answer per photo ("does it start a new item?"), so
  // the model has to look at every index and can't silently drop one.
  const strictPrompt = `${prompt.split("Group them into items.")[0]}
For EVERY photo index from 0 to ${n - 1} (that is ${n} entries, in order, none skipped),
say whether that photo starts a new item (a clear full front view of a new garment).
Photo 0 always starts a new item. Respond with JSON like:
{ "photos": [ { "index": 0, "startsNewItem": true }, { "index": 1, "startsNewItem": false }, ... ] }`;

  let lastError: string | null = null;

  // gpt-4o-mini, not gpt-4o: deciding "does this photo start a new item"
  // is an easier call than the full per-item analysis (which also runs on
  // mini), and mini is cheaper and faster.
  //
  // Network / rate-limit failures retry (up to MAX_ATTEMPTS). A complete
  // but imperfect answer (a photo missing or listed twice) gets ONE strict
  // retry, then is repaired in code (src/lib/grouping-repair.ts) -- one
  // dropped photo never fails the whole batch any more (Nov 2026: Sel's
  // first real 28-photo batch failed on "missing: [9]").
  async function ask(content: string, schema: object): Promise<unknown> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const data = (await openAIPost(apiKey, {
          model: visionModel(),
          max_tokens: 4000,
          response_format: { type: "json_schema", json_schema: { name: "photo_grouping", strict: true, schema } },
          messages: [{ role: "user", content: [{ type: "text", text: content }, ...imageContent] }],
        })) as { choices?: { message?: { content?: string } }[] };
        const rawText = data.choices?.[0]?.message?.content ?? "";
        try {
          return JSON.parse(rawText.replace(/```json|```/g, "").trim());
        } catch {
          lastError = "Could not parse grouping response.";
          return null;
        }
      } catch (err) {
        lastError = (err as Error).message;
        const isRateLimit = (err as { isRateLimit?: boolean }).isRateLimit;
        if (attempt < MAX_ATTEMPTS) await delay(isRateLimit ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS * attempt);
      }
    }
    throw new Error(`Request failed after ${MAX_ATTEMPTS} attempts: ${lastError}`);
  }

  const groupsSchema = {
    type: "object",
    additionalProperties: false,
    required: ["groups"],
    properties: { groups: { type: "array", items: { type: "array", items: { type: "integer" } } } },
  };
  const strictSchema = {
    type: "object",
    additionalProperties: false,
    required: ["photos"],
    properties: {
      photos: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["index", "startsNewItem"],
          properties: { index: { type: "integer" }, startsNewItem: { type: "boolean" } },
        },
      },
    },
  };


    const first = (await ask(prompt, groupsSchema)) as { groups?: unknown } | null;
    const firstCheck = checkGrouping(first?.groups, n);
    if (firstCheck.ok) return { groups: first!.groups as number[][] };

    // One strict retry. Its per-photo answer always covers every photo.
    let strict: { photos?: unknown } | null = null;
    try {
      strict = (await ask(strictPrompt, strictSchema)) as { photos?: unknown } | null;
    } catch {
      strict = null;
    }
    if (strict && Array.isArray(strict.photos) && strict.photos.length > 0) {
      return { groups: groupsFromStarts(strict.photos, n), retried: true };
    }

    // Fall back: repair the first answer and tell the seller what moved.
    const r = repairGroups(first?.groups, n);
    return { groups: r.groups, repairs: { autoPlaced: r.autoPlaced, duplicatesRemoved: r.duplicatesRemoved, unusable: r.unusable } };
}
