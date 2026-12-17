// Turns a colour logo into pure black and white for a thermal printer
// (1-bit, no grey). Pure: works on RGBA pixel arrays, tested.
//
// Solid (default): Otsu's cut-off point, moved by the Lighter/Darker slider.
// Dots: Atkinson dithering, for photos / shaded art.
// Transparent pixels count as white. "Remove background" also whitens
// near-white pixels; "Swap black and white" inverts the logo's own pixels.

export interface BwOptions {
  style: "solid" | "dots";
  /** -50 (lighter) .. 50 (darker). */
  darkness: number;
  removeBg: boolean;
  invert: boolean;
}

export interface BwResult {
  /** 1 = black dot, row by row. */
  black: Uint8Array;
  width: number;
  height: number;
  /** Share of dots that print black (0-1). */
  blackRatio: number;
}

/** Luminance 0-255 with transparency flattened onto white. */
export function luminance(rgba: ArrayLike<number>, w: number, h: number, removeBg: boolean, invert = false): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const y0 = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    // Swap only the logo's own pixels: transparent areas stay white paper.
    const y = invert ? 255 - y0 : y0;
    let v = y * a + 255 * (1 - a);
    if (removeBg && v >= 235) v = 255;
    out[i] = v;
  }
  return out;
}

/** Otsu's method: the grey level that best splits dark from light. */
export function otsu(lum: ArrayLike<number>): number {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < lum.length; i++) hist[lum[i] | 0]++;
  const total = lum.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, bestT = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; bestT = t; }
  }
  // Plain logos (mostly white + one ink colour): put the cut between them.
  return Math.max(40, Math.min(220, bestT + 1));
}

export function toBlackWhite(rgba: ArrayLike<number>, w: number, h: number, o: BwOptions): BwResult {
  const lum = luminance(rgba, w, h, o.removeBg, o.invert);
  const black = new Uint8Array(w * h);
  const shift = Math.max(-50, Math.min(50, o.darkness)) * 1.6;
  if (o.style === "dots") {
    // Atkinson: spreads 6/8 of the error to six neighbours (cleaner than
    // Floyd-Steinberg on high-contrast art at 203 dpi).
    const buf = new Float32Array(w * h);
    for (let i = 0; i < lum.length; i++) buf[i] = Math.max(0, Math.min(255, lum[i] - shift));
    const add = (x: number, y: number, e: number) => { if (x >= 0 && x < w && y < h) buf[y * w + x] += e; };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const old = buf[i];
        const isBlack = old < 128;
        black[i] = isBlack ? 1 : 0;
        const err = (old - (isBlack ? 0 : 255)) / 8;
        add(x + 1, y, err); add(x + 2, y, err);
        add(x - 1, y + 1, err); add(x, y + 1, err); add(x + 1, y + 1, err);
        add(x, y + 2, err);
      }
    }
  } else {
    const cut = Math.max(1, Math.min(254, otsu(lum) + shift));
    for (let i = 0; i < lum.length; i++) black[i] = lum[i] < cut ? 1 : 0;
  }
  let n = 0;
  for (let i = 0; i < black.length; i++) n += black[i];
  return { black, width: w, height: h, blackRatio: black.length ? n / black.length : 0 };
}

/** Cut away blank (white) margins around the black dots. */
export function trimWhite(r: BwResult): BwResult {
  let x0 = r.width, y0 = r.height, x1 = -1, y1 = -1;
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    if (r.black[y * r.width + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return { ...r, width: 0, height: 0, black: new Uint8Array(0) };
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const black = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) black.set(r.black.subarray((y + y0) * r.width + x0, (y + y0) * r.width + x0 + w), y * w);
  return { black, width: w, height: h, blackRatio: r.blackRatio };
}

/** Plain-English warnings for the preview. */
export function logoWarnings(r: BwResult, sourceDarkRatio?: number): string[] {
  const out: string[] = [];
  if (r.width === 0) out.push("Nothing would print. Try Darker, or turn off Swap black and white.");
  else if (r.blackRatio > 0.6) out.push("Lots of black. Prints may smear and use more label. Try Swap black and white or Lighter.");
  if (sourceDarkRatio !== undefined && r.width > 0 && r.blackRatio < sourceDarkRatio * 0.5) out.push("Some thin lines may disappear. Try Darker.");
  return out;
}

/** Most of the image dark (white-on-black art)? Then suggest swapping. */
export function looksInverted(rgba: ArrayLike<number>, w: number, h: number): boolean {
  const lum = luminance(rgba, w, h, false);
  let dark = 0;
  for (let i = 0; i < lum.length; i++) if (lum[i] < 100) dark++;
  return lum.length > 0 && dark / lum.length > 0.6;
}
