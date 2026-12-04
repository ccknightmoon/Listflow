// Browser side of the speed-plan photo pipeline (pure rules in photo-pipeline.ts).
// One decode -> one resize -> optional auto-fix on the same pixels -> one JPEG
// Blob. Never builds a base64 copy of the full-size photo. Any failure in
// the fast path falls back to an <img> decode of an object URL (still no
// base64), and a failing auto-fix keeps the photo unchanged.
import { coverScore, coverStats, enhanceParams, isNoChange, NO_CHANGE, type EnhanceParams } from "@/lib/photo-enhance";
import { applyToCanvas, grayOf, hashOf } from "@/lib/photo-enhance-client";
import { fitWithin, LISTING_JPEG_QUALITY, LISTING_MAX_DIM } from "@/lib/photo-pipeline";

export interface ProcessedPhoto {
  blob: Blob;
  /** The untouched photo when auto-fix changed it ("Use original"). */
  original: Blob | null;
  width: number;
  height: number;
  changed: boolean;
  params: EnhanceParams;
  score: number;
  hash: string | null;
}

async function decode(file: Blob): Promise<{ src: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image" = apply the photo's EXIF rotation (portrait iPhone shots stay upright).
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
      return { src: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close() };
    } catch {
      /* fall through: older Safari / HEIC the bitmap path can't read */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not load image"));
      i.src = url;
    });
    return { src: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save photo"))), "image/jpeg", quality);
  });
}

/** One photo from the picker/camera -> a listing-size JPEG Blob (+ original when fixed). */
export async function processPhoto(file: Blob, opts: { fix: boolean; maxDim?: number; quality?: number } = { fix: true }): Promise<ProcessedPhoto> {
  const quality = opts.quality ?? LISTING_JPEG_QUALITY;
  const d = await decode(file);
  const canvases: HTMLCanvasElement[] = [];
  try {
    const { width, height } = fitWithin(d.width, d.height, opts.maxDim ?? LISTING_MAX_DIM);
    if (!width || !height) throw new Error("Empty image");
    const base = document.createElement("canvas");
    canvases.push(base);
    base.width = width;
    base.height = height;
    const ctx = base.getContext("2d");
    if (!ctx) throw new Error("Could not get canvas context");
    ctx.drawImage(d.src, 0, 0, width, height);
    d.release();

    let params: EnhanceParams = NO_CHANGE;
    let score = 0;
    try {
      const sw = 160, sh = Math.max(16, Math.round((height / width) * 160));
      const gray = grayOf(base, width, height, sw, sh);
      score = coverScore(coverStats(gray, sw, sh));
      if (opts.fix) params = enhanceParams(gray, sw, sh);
    } catch {
      params = NO_CHANGE;
    }
    if (isNoChange(params)) {
      return { blob: await toBlob(base, quality), original: null, width, height, changed: false, params, score, hash: hashOf(base, width, height) };
    }
    const fixed = applyToCanvas(base, width, height, params);
    canvases.push(fixed);
    const [blob, original] = await Promise.all([toBlob(fixed, quality), toBlob(base, quality)]);
    return { blob, original, width: fixed.width, height: fixed.height, changed: true, params, score, hash: hashOf(fixed, fixed.width, fixed.height) };
  } finally {
    try { d.release(); } catch { /* already released */ }
    for (const c of canvases) c.width = 0; // free canvas memory now, not at GC time
  }
}

/** Blob -> base64 (no data: prefix), only when a photo must be sent inline. */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Could not read photo"));
    r.readAsDataURL(blob);
  });
}
