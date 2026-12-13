// Speed plan P1-5: one decode, one resize, one JPEG save per photo, kept as
// a Blob (binary, outside the JS heap) instead of base64 strings.
//
// Before: FileReader -> full-size base64 (4-7 MB string for a 12 MP photo)
// -> <img> decode -> canvas 1024 px -> JPEG 0.75 -> base64 -> auto-fix
// decodes it again -> JPEG 0.85 (a second lossy save) -> two base64 copies
// held in React state per photo (`data` + `previewUrl`).
// Now: createImageBitmap(file) (EXIF orientation applied by the browser) ->
// canvas at <= 1600 px (eBay's zoom size) -> auto-fix on that same canvas ->
// ONE canvas.toBlob(JPEG). The untouched photo (for "Use original") is a
// second encode of the unfixed pixels, never a re-encode of a JPEG.
// Pure helpers here are tested; the browser part lives in
// photo-pipeline-client.ts.

/** eBay recommends 1600 px on the long side for zoom. */
export const LISTING_MAX_DIM = 1600;
/**
 * JPEG quality for listing photos. 0.82 until Dec 13, 2026; Sel's December
 * batches averaged ~1.2 MB a photo at 0.82. 0.75 saves roughly a quarter of
 * the bytes (storage + downloads) at the same 1600 px size: eBay re-saves
 * every picture anyway, and zoom is set by the pixel size, not this.
 */
export const LISTING_JPEG_QUALITY = 0.75;
/** Photo decodes in flight at once (a 12 MP decode is ~48 MB on iPhone). */
export const DECODE_CONCURRENCY = 2;

/** Pure: size that fits in `max` x `max`, keeping the aspect ratio; never upscales. */
export function fitWithin(width: number, height: number, max = LISTING_MAX_DIM): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  if (width <= max && height <= max) return { width: Math.round(width), height: Math.round(height) };
  const s = max / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

/** Pure: a stable storage key for one photo of one batch (retries reuse the same file name). */
export function photoKey(batchId: string, index: number): string {
  const b = String(batchId).replace(/[^A-Za-z0-9]/g, "").slice(0, 40) || "batch";
  return `b${b}-${Math.max(0, Math.floor(index))}`;
}

/** Pure: rough base64 size of a blob of `bytes` (for memory estimates/tests). */
export function base64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4;
}

/**
 * Pure: memory a batch keeps in the page (bytes). Blob photos count once;
 * legacy base64 photos count twice (data + data-URL preview).
 */
export function batchMemoryEstimate(photos: Array<{ blobBytes?: number; base64Chars?: number }>): number {
  let total = 0;
  for (const p of photos) {
    if (p.blobBytes) total += p.blobBytes;
    else if (p.base64Chars) total += p.base64Chars * 2 * 2; // two UTF-16 strings
  }
  return total;
}

/** Pure: storage file name. A stable `key` (speed plan P1-5) means a retried upload reuses the same name. */
export function photoFileName(userId: string, key?: string, now = Date.now(), rand = Math.random().toString(36).slice(2)): string {
  const safe = key && /^[A-Za-z0-9_-]{6,80}$/.test(key) ? key : null;
  return `${userId}/${safe ?? `${now}-${rand}`}.jpg`;
}

/** Pure: a retry whose first try actually landed gets "already exists" -- that's a success. */
export function isAlreadyExists(message: string | undefined): boolean {
  return !!message && /already exists|duplicate/i.test(message);
}

