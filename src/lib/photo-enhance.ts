// Auto photo fix (release/v3, Settings → Photos → "Auto-fix new photos"):
// straighten, trim plain background, brighten dark shots, and pick the best
// front shot as the cover. Pure maths on a small grayscale copy of the photo
// (the browser part is photo-enhance-client.ts), so it's testable and the
// same photo always gets the same fix.
//
// Non-destructive: the untouched photo is uploaded too and kept in
// drafts.photo_originals ({fixedUrl: originalUrl}); "Use original" swaps it
// back. Conservative on purpose: when unsure, change nothing.

export interface EnhanceParams {
  /** Degrees to rotate (clockwise positive), |angle| in [1, 8] or 0. */
  angle: number;
  /** Crop box as fractions of the (rotated) photo, or null = no crop. */
  crop: { x: number; y: number; w: number; h: number } | null;
  /** out = clamp(in * gain + offset), or null = no change. */
  tone: { gain: number; offset: number } | null;
}

export const NO_CHANGE: EnhanceParams = { angle: 0, crop: null, tone: null };

export function isNoChange(p: EnhanceParams): boolean {
  return p.angle === 0 && !p.crop && !p.tone;
}

const MAX_ANGLE = 8;
const MAX_GAIN = 1.6;

function percentile(hist: number[], total: number, p: number): number {
  let acc = 0;
  const target = total * p;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

/** Brighten / stretch only dark or flat photos. Bright, contrasty photos are left alone. */
export function toneFor(gray: ArrayLike<number>): EnhanceParams["tone"] {
  const hist = new Array<number>(256).fill(0);
  let sum = 0;
  for (let i = 0; i < gray.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round(gray[i])));
    hist[v]++;
    sum += v;
  }
  const n = gray.length || 1;
  const mean = sum / n;
  const lo = percentile(hist, n, 0.02);
  const hi = percentile(hist, n, 0.98);
  const range = Math.max(1, hi - lo);
  // Already well exposed with good contrast: nothing to do.
  if (mean >= 110 && range >= 180) return null;
  // Stretch [lo, hi] towards [0, 245] (not 255: keeps white garments from blowing out).
  let gain = Math.min(MAX_GAIN, 245 / range);
  let offset = -lo * gain;
  // Dark photo: make sure the mean lands around 128 (bounded by MAX_GAIN).
  const newMean = mean * gain + offset;
  if (newMean < 120) {
    const extra = Math.min(40, 128 - newMean);
    offset += extra;
  }
  gain = Math.round(gain * 100) / 100;
  offset = Math.round(offset);
  if (Math.abs(gain - 1) < 0.08 && Math.abs(offset) < 8) return null;
  return { gain, offset };
}

/**
 * Tilt by projection: strong edge points (Sobel) are projected onto the rows
 * and columns of the photo rotated by each candidate angle (±8°, 0.5° steps).
 * At the right angle, straight edges (hem, shoulders, table, box) collapse
 * into a few rows/columns, so the sum of squared bin counts peaks. Only a
 * clear peak of 1°+ counts; curvy or noisy photos give no clear peak → 0.
 */
export function tiltFor(gray: ArrayLike<number>, w: number, h: number): number {
  const xs: number[] = [], ys: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1] - gray[i - w - 1] - 2 * gray[i - 1] - gray[i + w - 1];
      const gy = gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1] - gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1];
      if (Math.abs(gx) + Math.abs(gy) < 160) continue;
      xs.push(x - w / 2);
      ys.push(y - h / 2);
    }
  }
  if (xs.length < (w * h) / 200) return 0;
  const size = Math.ceil(Math.hypot(w, h)) + 2;
  const scoreAt = (deg: number) => {
    const t = (deg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
    const rows = new Float64Array(size), cols = new Float64Array(size);
    for (let k = 0; k < xs.length; k++) {
      rows[Math.round(-xs[k] * sn + ys[k] * c + size / 2)]++;
      cols[Math.round(xs[k] * c + ys[k] * sn + size / 2)]++;
    }
    let sc = 0;
    for (let k = 0; k < size; k++) sc += rows[k] * rows[k] + cols[k] * cols[k];
    return sc;
  };
  const scores: Array<{ deg: number; sc: number }> = [];
  for (let d = -MAX_ANGLE; d <= MAX_ANGLE; d += 0.5) scores.push({ deg: d, sc: scoreAt(d) });
  const best = scores.reduce((m, x) => (x.sc > m.sc ? x : m));
  const sorted = scores.map((x) => x.sc).sort((p, q) => p - q);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (best.sc < median * 1.25) return 0;
  if (Math.abs(best.deg) < 1) return 0;
  // Edges line up when the grid is turned by best.deg, so turn the photo the other way.
  return -best.deg === 0 ? 0 : -best.deg;
}

/**
 * Trim a plain border (floor, wall, sheet): rows/columns whose pixels all
 * stay close to the border colour. Keeps a 4% margin; only crops when it
 * removes at least 8% of the area and keeps at least 55% of each side.
 */
export function cropFor(gray: ArrayLike<number>, w: number, h: number): EnhanceParams["crop"] {
  if (w < 16 || h < 16) return null;
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(gray[x], gray[(h - 1) * w + x]);
  for (let y = 0; y < h; y++) border.push(gray[y * w], gray[y * w + w - 1]);
  border.sort((a, b) => a - b);
  const bg = border[Math.floor(border.length / 2)];
  const TOL = 28;
  const isContent = (v: number) => Math.abs(v - bg) > TOL;
  const rowHas = (y: number) => {
    let c = 0;
    for (let x = 0; x < w; x++) if (isContent(gray[y * w + x])) c++;
    return c > w * 0.02;
  };
  const colHas = (x: number) => {
    let c = 0;
    for (let y = 0; y < h; y++) if (isContent(gray[y * w + x])) c++;
    return c > h * 0.02;
  };
  let top = 0, bottom = h - 1, left = 0, right = w - 1;
  while (top < bottom && !rowHas(top)) top++;
  while (bottom > top && !rowHas(bottom)) bottom--;
  while (left < right && !colHas(left)) left++;
  while (right > left && !colHas(right)) right--;
  if (bottom <= top || right <= left) return null;
  const mx = Math.round(w * 0.04), my = Math.round(h * 0.04);
  top = Math.max(0, top - my);
  left = Math.max(0, left - mx);
  bottom = Math.min(h - 1, bottom + my);
  right = Math.min(w - 1, right + mx);
  const cw = right - left + 1, ch = bottom - top + 1;
  if (cw < w * 0.55 || ch < h * 0.55) return null;
  if (cw * ch > w * h * 0.92) return null;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { x: r(left / w), y: r(top / h), w: r(cw / w), h: r(ch / h) };
}

/** Everything for one photo, from a small grayscale copy (e.g. 160 px wide). */
export function enhanceParams(gray: ArrayLike<number>, w: number, h: number): EnhanceParams {
  return { angle: tiltFor(gray, w, h), crop: cropFor(gray, w, h), tone: toneFor(gray) };
}

// ---------------- cover photo ----------------

export interface CoverStats {
  /** Variance of the Laplacian (higher = sharper). */
  sharpness: number;
  /** Mean brightness 0-255. */
  mean: number;
  /** Share of the frame that isn't plain background (0-1). */
  fill: number;
}

export function coverStats(gray: ArrayLike<number>, w: number, h: number): CoverStats {
  let sum = 0, sumSq = 0, n = 0, total = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  for (let i = 0; i < gray.length; i++) total += gray[i];
  const crop = cropFor(gray, w, h);
  return {
    sharpness: n ? sumSq / n - (sum / n) ** 2 : 0,
    mean: gray.length ? total / gray.length : 0,
    fill: crop ? crop.w * crop.h : 1,
  };
}

/** 0-1: sharp, well exposed, garment filling the frame. */
export function coverScore(s: CoverStats): number {
  const sharp = Math.min(1, s.sharpness / 400);
  const exposure = 1 - Math.min(1, Math.abs(s.mean - 135) / 135);
  const fill = Math.max(0, Math.min(1, s.fill));
  return Math.round((0.45 * sharp + 0.3 * exposure + 0.25 * fill) * 1000) / 1000;
}

/**
 * Which photo of an item should be first (the eBay cover). Keeps the seller's
 * own first photo unless it's a tag / tape-measure / flaw close-up or clearly
 * worse (score under 60% of the best among the first 4 front-shot candidates).
 * Returns the index to move to the front (0 = keep order).
 */
export function pickCover(scores: Array<number | null>, notFront: ReadonlySet<number> = new Set()): number {
  const candidates = scores.map((s, i) => ({ s: s ?? 0, i })).slice(0, 4).filter((c) => !notFront.has(c.i));
  if (!candidates.length) return 0;
  const best = candidates.reduce((a, b) => (b.s > a.s ? b : a));
  const first = scores[0] ?? 0;
  if (notFront.has(0)) return best.i;
  if (best.i !== 0 && first < best.s * 0.6) return best.i;
  return 0;
}

/**
 * The AI's cover pick (vision field "coverPhoto": the side with the biggest
 * graphic, Sel Dec 10). Returns the index to move to the front, or 0 when
 * missing, out of range, or it's a tape-measure photo.
 */
export function aiCoverIndex(raw: unknown, photoCount: number, tapePhotos: unknown = []): number {
  const n = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n >= photoCount) return 0;
  if (Array.isArray(tapePhotos) && tapePhotos.includes(n)) return 0;
  return n;
}

/** Moves index `to Front` to position 0, keeping the rest in order. */
export function withCoverFirst<T>(items: T[], front: number): T[] {
  if (front <= 0 || front >= items.length) return items.slice();
  return [items[front], ...items.slice(0, front), ...items.slice(front + 1)];
}

// ---------------- perceptual hash (duplicate catcher) ----------------

/** 64-bit difference hash from a 9x8 grayscale thumbnail (row-major, 72 values) → 16 hex chars. */
export function dHash(gray9x8: ArrayLike<number>): string {
  if (gray9x8.length !== 72) throw new Error("dHash needs a 9x8 grayscale image");
  let hex = "";
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) byte = (byte << 1) | (gray9x8[y * 9 + x] > gray9x8[y * 9 + x + 1] ? 1 : 0);
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/** Bits that differ between two 16-hex hashes (0 = same picture, ≤10 = very likely the same item). */
export function hammingHex(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) return 64;
  let d = 0;
  for (let i = 0; i < 16; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

// ---------------- setting ----------------

/** app_settings.photo_enhance (migration 053). null/missing = ON (new uploads only). */
export function photoEnhanceEnabled(v: unknown): boolean {
  if (!v || typeof v !== "object") return true;
  return (v as { enabled?: unknown }).enabled !== false;
}

// ---------------- auto-crop of the main photo (Sel, Dec 17) ----------------

/** The garment's box on the cover photo, as fractions of the photo (0-1). */
export interface CoverBox { left: number; top: number; right: number; bottom: number }

/**
 * Vision field "coverBox": [left, top, right, bottom] around the whole item on
 * the cover photo, in 0-1000 (or 0-1) of the photo's width/height. [] or
 * anything odd = null (no crop).
 */
export function parseCoverBox(raw: unknown): CoverBox | null {
  let v: unknown = raw;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    v = [o.left ?? o.x0, o.top ?? o.y0, o.right ?? o.x1, o.bottom ?? o.y1];
  }
  if (!Array.isArray(v) || v.length !== 4) return null;
  const n = v.map((x) => (typeof x === "string" && x.trim() !== "" ? Number(x) : x));
  if (!n.every((x): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0)) return null;
  const scale = n.some((x) => x > 1) ? 1000 : 1;
  if (n.some((x) => x > scale)) return null;
  const [left, top, right, bottom] = n.map((x) => x / scale);
  // A box this small is almost surely a misread (a logo, a tag), not the garment.
  if (right - left < 0.25 || bottom - top < 0.25) return null;
  return { left, top, right, bottom };
}

/** Pixel rectangle to keep from a photo. */
export interface CropRect { x: number; y: number; w: number; h: number }

/** Smallest kept side (px): eBay wants 500+, and a soft photo looks worse than wall. */
export const AUTO_CROP_MIN_SIDE = 800;

/**
 * Where to crop the main photo so the item fills it: the AI's box plus ~5%
 * room, then widened toward a square (eBay's grid is square), never past the
 * photo's edges. Null = leave the photo alone: the crop would remove under 8%
 * (not worth it), keep under half of either side (box is probably wrong), or
 * leave fewer than AUTO_CROP_MIN_SIDE pixels on the long side.
 */
export function coverCropRect(box: CoverBox, width: number, height: number, pad = 0.05): CropRect | null {
  if (!(width > 0 && height > 0)) return null;
  const bw = (box.right - box.left) * width;
  const bh = (box.bottom - box.top) * height;
  const room = Math.max(bw, bh) * pad;
  let x0 = Math.max(0, box.left * width - room);
  let x1 = Math.min(width, box.right * width + room);
  let y0 = Math.max(0, box.top * height - room);
  let y1 = Math.min(height, box.bottom * height + room);
  // Toward a square: grow the short side evenly, shifting when it meets an edge.
  const grow = (a: number, b: number, want: number, max: number): [number, number] => {
    const extra = Math.max(0, want - (b - a));
    let na = a - extra / 2;
    let nb = b + extra / 2;
    if (na < 0) { nb = Math.min(max, nb - na); na = 0; }
    if (nb > max) { na = Math.max(0, na - (nb - max)); nb = max; }
    return [na, nb];
  };
  const side = Math.max(x1 - x0, y1 - y0);
  [x0, x1] = grow(x0, x1, side, width);
  [y0, y1] = grow(y0, y1, side, height);
  const x = Math.round(x0), y = Math.round(y0);
  const w = Math.round(x1) - x, h = Math.round(y1) - y;
  if (w < width * 0.5 || h < height * 0.5) return null;
  if (w * h > width * height * 0.92) return null;
  if (Math.max(w, h) < AUTO_CROP_MIN_SIDE) return null;
  return { x, y, w, h };
}
