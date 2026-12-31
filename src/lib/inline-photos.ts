// Dec 30, 2026 (Sel's black polo, "That's too large to send"): four of its
// photos never finished uploading on a weak signal, so the AI read got them as
// full-size pictures inside one request: ~6 MB, over Vercel's 4.5 MB limit,
// and every Retry sent the same thing. The limit used to be a photo COUNT (6);
// this is the size rule. Pure: the page passes in how to make a smaller copy.

/** Vercel refuses a request body over 4.5 MB; the rest is room for links, the price photo and JSON. */
export const INLINE_BUDGET = 3_600_000;
/** After a "too large" answer anyway: one more try with much smaller copies. */
export const INLINE_BUDGET_SMALL = 1_200_000;
/** Longest side of each smaller copy, tried in this order (full size is 1600). */
export const INLINE_DIMS = [1400, 1200, 1000, 800, 600] as const;

/** Base64 photos all together under the size limit as they are? */
export function fitsInline(photos: Array<string | null>, budget = INLINE_BUDGET): boolean {
  return photos.reduce((n, p) => n + (p?.length ?? 0), 0) <= budget;
}

/**
 * The same photos, together never over `budget` characters of base64. Photos
 * that already fit stay untouched; otherwise the biggest one is made smaller,
 * one step at a time, until the set fits. A photo that can't be made smaller
 * is left out (null) only when nothing else helps.
 */
export async function fitInline(
  photos: Array<string | null>,
  shrink: (index: number, maxDim: number) => Promise<string | null>,
  budget = INLINE_BUDGET,
): Promise<Array<string | null>> {
  const out = [...photos];
  const nextDim = out.map(() => 0);
  while (!fitsInline(out, budget)) {
    let big = -1;
    out.forEach((p, i) => { if (p && nextDim[i] < INLINE_DIMS.length && (big < 0 || p.length > out[big]!.length)) big = i; });
    if (big < 0) {
      // Every photo is as small as it gets: the biggest one goes.
      out.forEach((p, i) => { if (p && (big < 0 || p.length > out[big]!.length)) big = i; });
      out[big] = null;
      continue;
    }
    const small = await shrink(big, INLINE_DIMS[nextDim[big]++]).catch(() => null);
    if (small && small.length < out[big]!.length) out[big] = small;
  }
  return out;
}
