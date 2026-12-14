// Splitting a stretch of photos with no SKU photos inside it by how they
// look (Dec 14, 2026; advisor). The stretch is cut into parts; each part
// after the first also gets the last few photos before it ("context") so the
// AI can tell whether the part's first photo is still the same garment.
// Pure: the page sends each part to /api/group-photos (mode "look").

export const LOOK_CONTEXT = 3;
export const LOOK_NEW_PER_PART = 12;
/** Typical photos per garment; outside this an item is flagged, never auto-fixed. */
export const LOOK_MIN_PHOTOS = 3;
export const LOOK_MAX_PHOTOS = 24;

export type LookKind = "full" | "closeup" | "tag" | "tape" | "lining" | "other";

export interface LookChunk {
  /** Photo numbers sent, in order. The first `context` are the end of the previous part. */
  photos: number[];
  context: number;
}

export interface LookAnswer {
  starts: number[];
  unsure: number[];
  kinds: LookKind[];
}

export interface LookResult {
  items: number[][];
  /** Photo numbers where the AI wasn't sure a new garment starts (or doesn't). */
  unsure: number[];
  /** Items (0-based within `items`) that look off: too few/many photos or no full view. */
  odd: { item: number; why: "few" | "many" | "no_full" }[];
}

export function lookChunks(indices: number[], size = LOOK_NEW_PER_PART, context = LOOK_CONTEXT): LookChunk[] {
  const n = Math.max(2, size);
  const out: LookChunk[] = [];
  for (let i = 0; i < indices.length; i += n) {
    const fresh = indices.slice(i, i + n);
    const ctx = indices.slice(Math.max(0, i - context), i);
    out.push({ photos: [...ctx, ...fresh], context: ctx.length });
  }
  return out;
}

/** Same key for the same part, so a retry only re-sends the parts that failed. */
export function lookChunkKey(chunk: LookChunk): string {
  return `${chunk.context}:${chunk.photos.join(",")}`;
}

/** Joins the parts' answers into items, in shot order, and checks them. */
export function joinLookAnswers(chunks: LookChunk[], answers: LookAnswer[]): LookResult {
  const items: number[][] = [];
  const unsure: number[] = [];
  const kindOf = new Map<number, LookKind>();
  chunks.forEach((chunk, c) => {
    const a = answers[c] ?? { starts: [0], unsure: [], kinds: [] };
    const starts = new Set(a.starts);
    const doubt = new Set(a.unsure);
    for (let k = chunk.context; k < chunk.photos.length; k++) {
      const photo = chunk.photos[k];
      const kind = a.kinds[k];
      if (kind) kindOf.set(photo, kind);
      const isNew = items.length === 0 || starts.has(k);
      if (isNew) items.push([photo]);
      else items[items.length - 1].push(photo);
      if (k > 0 && items.length > 0 && doubt.has(k)) unsure.push(photo);
    }
  });
  const odd: LookResult["odd"] = [];
  items.forEach((g, i) => {
    if (g.length < LOOK_MIN_PHOTOS) odd.push({ item: i, why: "few" });
    else if (g.length > LOOK_MAX_PHOTOS) odd.push({ item: i, why: "many" });
    else if (kindOf.size > 0 && !g.some((p) => kindOf.get(p) === "full")) odd.push({ item: i, why: "no_full" });
  });
  return { items, unsure, odd };
}

/** Is this failure worth sending again (signal, timeout, server busy)? */
export function retryableLookError(err: unknown): boolean {
  const e = err as { network?: boolean; status?: number; name?: string };
  if (e?.network || e?.name === "AbortError") return true;
  return typeof e?.status === "number" && (e.status === 429 || e.status === 408 || e.status >= 500);
}
