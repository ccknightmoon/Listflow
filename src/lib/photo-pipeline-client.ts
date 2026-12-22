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
  /** Small copy (opts.thumbDim px) made from the same pixels: grid + grouping. */
  thumb?: Blob | null;
  /** Bigger small copy (opts.sharpDim px): the SKU card search reads it. */
  sharp?: Blob | null;
}

async function smallCopy(src: HTMLCanvasElement, w: number, h: number, dim: number, out: HTMLCanvasElement[]): Promise<Blob | null> {
  try {
    const f = fitWithin(w, h, dim);
    if (!f.width || !f.height) return null;
    const c = document.createElement("canvas");
    out.push(c);
    c.width = f.width;
    c.height = f.height;
    const cx = c.getContext("2d");
    if (!cx) return null;
    cx.drawImage(src, 0, 0, f.width, f.height);
    return await toBlob(c, 0.7);
  } catch {
    return null; // a thumbnail is a nice-to-have: the full photo still works
  }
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
export async function processPhoto(file: Blob, opts: { fix: boolean; maxDim?: number; quality?: number; thumbDim?: number; sharpDim?: number } = { fix: true }): Promise<ProcessedPhoto> {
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
      const [blob, thumb, sharp] = await Promise.all([toBlob(base, quality), opts.thumbDim ? smallCopy(base, width, height, opts.thumbDim, canvases) : null, opts.sharpDim ? smallCopy(base, width, height, opts.sharpDim, canvases) : null]);
      return { blob, original: null, width, height, changed: false, params, score, hash: hashOf(base, width, height), thumb, sharp };
    }
    const fixed = applyToCanvas(base, width, height, params);
    canvases.push(fixed);
    const [blob, original, thumb, sharp] = await Promise.all([toBlob(fixed, quality), toBlob(base, quality), opts.thumbDim ? smallCopy(fixed, fixed.width, fixed.height, opts.thumbDim, canvases) : null, opts.sharpDim ? smallCopy(fixed, fixed.width, fixed.height, opts.sharpDim, canvases) : null]);
    return { blob, original, width: fixed.width, height: fixed.height, changed: true, params, score, hash: hashOf(fixed, fixed.width, fixed.height), thumb, sharp };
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

/**
 * Auto-crop of the main photo (Sel, Dec 17): keep only `pick(width, height)`
 * of the photo. Null when the rule says leave it (or anything fails): the
 * photo is never made worse by a crop that couldn't be done.
 */
export async function cropPhotoBlob(
  blob: Blob,
  pick: (width: number, height: number) => { x: number; y: number; w: number; h: number } | null,
  opts: { quality?: number; thumbDim?: number; quarterTurns?: number } = {},
): Promise<{ blob: Blob; thumb: Blob | null; width: number; height: number } | null> {
  let d: Awaited<ReturnType<typeof decode>> | null = null;
  const canvases: HTMLCanvasElement[] = [];
  try {
    d = await decode(blob);
    const turns = (((opts.quarterTurns ?? 0) % 4) + 4) % 4;
    let src: CanvasImageSource = d.src;
    let sw = d.width, sh = d.height;
    if (turns) {
      // Turn the whole photo first (clockwise); the frame is in turned pixels.
      const t = document.createElement("canvas");
      canvases.push(t);
      t.width = turns % 2 ? d.height : d.width;
      t.height = turns % 2 ? d.width : d.height;
      const tx = t.getContext("2d");
      if (!tx) return null;
      tx.translate(t.width / 2, t.height / 2);
      tx.rotate((turns * Math.PI) / 2);
      tx.drawImage(d.src, -d.width / 2, -d.height / 2);
      src = t;
      sw = t.width;
      sh = t.height;
    }
    const r = pick(sw, sh);
    if (!r) return null;
    const c = document.createElement("canvas");
    canvases.push(c);
    c.width = r.w;
    c.height = r.h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    const [out, thumb] = await Promise.all([
      toBlob(c, opts.quality ?? LISTING_JPEG_QUALITY),
      opts.thumbDim ? smallCopy(c, r.w, r.h, opts.thumbDim, canvases) : null,
    ]);
    return { blob: out, thumb, width: r.w, height: r.h };
  } catch {
    return null;
  } finally {
    try { d?.release(); } catch { /* already released */ }
    for (const c of canvases) c.width = 0;
  }
}
