// Browser side of Auto photo fix (pure maths in photo-enhance.ts).
// Works on the already-resized photo (≤ the batch's max size), so the extra
// time is a few tens of ms per photo. Any failure = the photo unchanged.
import { enhanceParams, isNoChange, coverStats, coverScore, dHash, type EnhanceParams } from "@/lib/photo-enhance";

export interface EnhancedPhoto {
  dataUrl: string;
  changed: boolean;
  params: EnhanceParams;
  /** Cover score 0-1 (pickCover). */
  score: number;
  /** Perceptual hash of the final photo (duplicate catcher). */
  hash: string | null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = src;
  });
}

export function grayOf(img: CanvasImageSource, sw: number, sh: number, w: number, h: number): Float64Array {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(img, 0, 0, sw, sh, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return g;
}

/** Hash of any image source (9x8 grayscale). */
export function hashOf(img: CanvasImageSource, w: number, h: number): string | null {
  try {
    return dHash(grayOf(img, w, h, 9, 8));
  } catch {
    return null;
  }
}

function apply(img: HTMLImageElement, p: EnhanceParams, quality: number): string {
  return applyToCanvas(img, img.naturalWidth, img.naturalHeight, p).toDataURL("image/jpeg", quality);
}

/** Rotate / crop / tone `img` (W x H) into a new canvas (speed plan: shared with the one-encode pipeline). */
export function applyToCanvas(img: CanvasImageSource, W: number, H: number, p: EnhanceParams): HTMLCanvasElement {
  // 1. rotate around the centre, scaled up just enough that no empty corner shows.
  const rot = document.createElement("canvas");
  rot.width = W;
  rot.height = H;
  const rc = rot.getContext("2d")!;
  rc.fillStyle = "#fff";
  rc.fillRect(0, 0, W, H);
  if (p.angle) {
    const t = (Math.abs(p.angle) * Math.PI) / 180;
    const scale = Math.cos(t) + Math.sin(t) * Math.max(W / H, H / W);
    rc.translate(W / 2, H / 2);
    rc.rotate((p.angle * Math.PI) / 180);
    rc.scale(scale, scale);
    rc.drawImage(img, -W / 2, -H / 2);
    rc.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    rc.drawImage(img, 0, 0);
  }
  // 2. crop
  const cx = p.crop ? Math.round(p.crop.x * W) : 0, cy = p.crop ? Math.round(p.crop.y * H) : 0;
  const cw = p.crop ? Math.round(p.crop.w * W) : W, ch = p.crop ? Math.round(p.crop.h * H) : H;
  const out = document.createElement("canvas");
  out.width = cw;
  out.height = ch;
  const oc = out.getContext("2d")!;
  oc.drawImage(rot, cx, cy, cw, ch, 0, 0, cw, ch);
  // 3. tone (same gain/offset on R, G and B: colours stay true)
  if (p.tone) {
    const id = oc.getImageData(0, 0, cw, ch);
    const d = id.data, { gain, offset } = p.tone;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i] * gain + offset;
      d[i + 1] = d[i + 1] * gain + offset;
      d[i + 2] = d[i + 2] * gain + offset;
    }
    oc.putImageData(id, 0, 0);
  }
  rot.width = 0; // free the intermediate canvas right away (iPhone memory)
  return out;
}

export async function enhancePhoto(dataUrl: string, opts: { fix: boolean; quality?: number } = { fix: true }): Promise<EnhancedPhoto> {
  try {
    const img = await loadImage(dataUrl);
    const W = img.naturalWidth, H = img.naturalHeight;
    const sw = 160, sh = Math.max(16, Math.round((H / W) * 160));
    const gray = grayOf(img, W, H, sw, sh);
    const score = coverScore(coverStats(gray, sw, sh));
    const params = opts.fix ? enhanceParams(gray, sw, sh) : { angle: 0, crop: null, tone: null };
    if (isNoChange(params)) return { dataUrl, changed: false, params, score, hash: hashOf(img, W, H) };
    const fixed = apply(img, params, opts.quality ?? 0.85);
    const out = await loadImage(fixed);
    return { dataUrl: fixed, changed: true, params, score, hash: hashOf(out, out.naturalWidth, out.naturalHeight) };
  } catch {
    return { dataUrl, changed: false, params: { angle: 0, crop: null, tone: null }, score: 0, hash: null };
  }
}
