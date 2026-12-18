// Background art for the thank-you card: thin, generic patterns drawn straight
// onto the 1-bit printer grid (no smoothing, no pictures), so they print
// cleanly on a thermal label. Rules from the print advisor (Dec 17, 2026):
// strokes and outlines only (no solid areas), 2-dot lines on Light and 3-dot
// on Medium, Light about 7% ink and never more than 18% in any 100x100 spot,
// nothing within EDGE dots of the label edge, and words never sit on a
// pattern (they get a clear space around them). Pure (no canvas): tested.

export type BgPlacement = "border" | "corners" | "full";
export type BgStrength = "light" | "medium";

export interface CardBackground {
  /** Pattern id from BG_PATTERNS, or "none". */
  pattern: string;
  placement: BgPlacement;
  strength: BgStrength;
}

export const NO_BACKGROUND: CardBackground = { pattern: "none", placement: "border", strength: "light" };

export const BG_CATEGORIES = [
  { id: "simple", label: "Simple" },
  { id: "retro", label: "Retro" },
  { id: "western", label: "Western" },
  { id: "varsity", label: "Varsity" },
  { id: "flowers", label: "Flowers" },
  { id: "deco", label: "Deco" },
  { id: "holidays", label: "Holidays" },
] as const;
export type BgCategory = (typeof BG_CATEGORIES)[number]["id"];

export const BG_PLACEMENTS: Array<{ id: BgPlacement; label: string }> = [
  { id: "border", label: "Border around the edge" },
  { id: "corners", label: "Corners only" },
  { id: "full", label: "Whole card" },
];
export const BG_STRENGTHS: Array<{ id: BgStrength; label: string }> = [
  { id: "light", label: "Light" },
  { id: "medium", label: "Medium" },
];

/** Dots kept clear at the label's edge (labels drift about 1 mm). */
export const EDGE = 16;
/** Width of the border band. */
const BAND = 56;
/** Keyline closing the border band / corner patches. */
const KEY = 3;
/** Corner patch radius. */
const CORNER_R = 180;
/** Clear space around words, logo and coupon. */
export const KNOCKOUT_PAD = 20;

/** Card padding when a pattern is on (the border takes room from every edge). */
export function contentPad(bg: CardBackground | null | undefined, normal: number): number {
  if (!bg || bg.pattern === "none" || bg.placement !== "border") return normal;
  return EDGE + BAND + KEY + 30;
}

/** Draws onto a 1-bit layer with square "pen" stamps on whole dots. */
class Pen {
  /** While set, dots collect here (one motif) instead of going on the layer. */
  buf: number[] | null = null;
  /** A motif dot that fell off the layer. */
  off = false;
  constructor(public w: number, public h: number, public sw: number, public data = new Uint8Array(w * h)) {}
  put(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) { this.off = true; return; }
    if (this.buf) this.buf.push(y * this.w + x);
    else this.data[y * this.w + x] = 1;
  }
  stamp(x: number, y: number, s = this.sw) {
    const x0 = Math.round(x) - (s >> 1), y0 = Math.round(y) - (s >> 1);
    for (let yy = y0; yy < y0 + s; yy++) for (let xx = x0; xx < x0 + s; xx++) this.put(xx, yy);
  }
  line(x0: number, y0: number, x1: number, y1: number) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= n; i++) this.stamp(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n);
  }
  poly(pts: Array<[number, number]>, closed = true) {
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      this.line(a[0], a[1], b[0], b[1]);
    }
  }
  /** Curve through f(t), t from 0 to 1. */
  curve(f: (t: number) => [number, number], steps: number) {
    let [px, py] = f(0);
    for (let i = 1; i <= steps; i++) {
      const [x, y] = f(i / steps);
      this.line(px, py, x, y);
      px = x; py = y;
    }
  }
  arc(cx: number, cy: number, r: number, a0 = 0, a1 = Math.PI * 2) {
    const steps = Math.max(8, Math.ceil((r * Math.abs(a1 - a0)) / 3));
    this.curve((t) => [cx + r * Math.cos(a0 + (a1 - a0) * t), cy + r * Math.sin(a0 + (a1 - a0) * t)], steps);
  }
  dot(cx: number, cy: number, d: number) {
    const r = d / 2;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.put(x, y);
  }
}

/** One motif drawn at tile origin (x, y); T = tile size (already scaled), m = medium. */
type Motif = (p: Pen, x: number, y: number, T: number, m: boolean, i: number, j: number) => void;
interface PatternDef {
  id: string;
  category: BgCategory;
  label: string;
  /** Base tile size in dots (Light uses x1.25). */
  tile: number;
  /** Shift every other row by half a tile. */
  offset?: boolean;
  /** Tile height when different from its width (ratio). */
  hRatio?: number;
  /** Lines that run on (stripes, waves): cut at the edges. Others are separate
   *  shapes, drawn whole or not at all (never half a star). */
  runs?: boolean;
  motif: Motif;
}

const star = (p: Pen, cx: number, cy: number, R: number) => {
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? R * 0.42 : R;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  p.poly(pts);
};
const heart = (p: Pen, cx: number, cy: number, s: number) =>
  p.curve((t) => {
    const a = t * Math.PI * 2;
    return [cx + (s / 16) * 16 * Math.sin(a) ** 3 * 0.6, cy - (s / 16) * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * 0.6];
  }, 48);
/** Same pseudo-random numbers on every print. */
const rnd = (i: number, j: number, k: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

const PATTERNS: PatternDef[] = [
  // Simple
  { id: "dots", category: "simple", label: "Polka dots", tile: 48, offset: true, motif: (p, x, y, T, m) => p.dot(x + T / 2, y + T / 2, m ? 12 : 10) },
  { id: "pinstripe", runs: true, category: "simple", label: "Pinstripe", tile: 26, motif: (p, x, y, T) => p.line(x, y, x, y + T) },
  { id: "diagonal", runs: true, category: "simple", label: "Diagonal lines", tile: 36, motif: (p, x, y, T) => p.line(x, y + T, x + T, y) },
  { id: "grid", runs: true, category: "simple", label: "Grid", tile: 44, motif: (p, x, y, T) => { p.line(x, y, x + T, y); p.line(x, y, x, y + T); } },
  // Retro
  { id: "waves", runs: true, category: "retro", label: "Waves", tile: 64, hRatio: 0.55, motif: (p, x, y, T) => p.curve((t) => [x + t * T, y + T * 0.27 + 8 * Math.sin(t * Math.PI * 2)], 24) },
  { id: "rings", category: "retro", label: "Rings", tile: 56, offset: true, motif: (p, x, y, T) => p.arc(x + T / 2, y + T / 2, T * 0.25) },
  { id: "rainbows", category: "retro", label: "Rainbows", tile: 80, offset: true, motif: (p, x, y, T) => { for (const k of [0.16, 0.26]) p.arc(x + T / 2, y + T * 0.6, T * k, Math.PI, Math.PI * 2); } },
  // Western
  { id: "stars", category: "western", label: "Stars", tile: 72, offset: true, motif: (p, x, y, T) => star(p, x + T / 2, y + T / 2, T * 0.17) },
  { id: "stitch", runs: true, category: "western", label: "Stitching", tile: 28, motif: (p, x, y, T) => { for (let k = 0; k < T; k += 14) p.line(x + k, y + T / 2, x + k + 7, y + T / 2); } },
  { id: "twill", category: "western", label: "Denim twill", tile: 24, offset: true, motif: (p, x, y) => p.line(x + 4, y + 14, x + 12, y + 6) },
  { id: "bandana", category: "western", label: "Bandana", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, r = T * 0.1;
    for (let k = 0; k < 4; k++) p.arc(cx + r * Math.cos((k * Math.PI) / 2), cy + r * Math.sin((k * Math.PI) / 2), r * 0.8);
    for (let k = 0; k < 8; k++) p.dot(cx + T * 0.3 * Math.cos((k * Math.PI) / 4), cy + T * 0.3 * Math.sin((k * Math.PI) / 4), 4);
  } },
  // Varsity
  { id: "chevrons", runs: true, category: "varsity", label: "Chevrons", tile: 36, hRatio: 1.2, motif: (p, x, y, T) => p.poly([[x, y + 14], [x + T / 2, y + 2], [x + T, y + 14]], false) },
  { id: "pennants", category: "varsity", label: "Pennants", tile: 60, offset: true, motif: (p, x, y, T) => p.poly([[x + T * 0.3, y + T * 0.25], [x + T * 0.3, y + T * 0.75], [x + T * 0.75, y + T / 2]]) },
  { id: "checks", category: "varsity", label: "Checks", tile: 30, motif: (p, x, y, T, _m, i, j) => { if ((i + j) % 2 === 0) p.poly([[x + 3, y + 3], [x + T - 3, y + 3], [x + T - 3, y + T - 3], [x + 3, y + T - 3]]); } },
  { id: "collar", runs: true, category: "varsity", label: "Collar stripes", tile: 72, motif: (p, x, y, T) => { for (const k of [6, 14, 22]) p.line(x, y + k, x + T, y + k); } },
  // Flowers
  { id: "tinyflowers", category: "flowers", label: "Tiny flowers", tile: 56, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    for (let k = 0; k < 5; k++) p.dot(cx + 7 * Math.cos(-Math.PI / 2 + (k * 2 * Math.PI) / 5), cy + 7 * Math.sin(-Math.PI / 2 + (k * 2 * Math.PI) / 5), 5);
  } },
  { id: "daisies", category: "flowers", label: "Daisies", tile: 76, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; p.line(cx + 5 * Math.cos(a), cy + 5 * Math.sin(a), cx + 13 * Math.cos(a), cy + 13 * Math.sin(a)); }
    p.dot(cx, cy, 4);
  } },
  { id: "vine", runs: true, category: "flowers", label: "Vine", tile: 80, hRatio: 0.8, motif: (p, x, y, T) => {
    const yy = (t: number) => y + T * 0.4 + 7 * Math.sin(t * Math.PI * 2);
    p.curve((t) => [x + t * T, yy(t)], 24);
    for (const t of [0.25, 0.75]) { const lx = x + t * T, ly = yy(t), d = t < 0.5 ? -1 : 1; p.poly([[lx, ly], [lx + 6, ly + d * 9], [lx + 12, ly]], false); }
  } },
  { id: "hearts", category: "flowers", label: "Hearts", tile: 64, offset: true, motif: (p, x, y, T) => heart(p, x + T / 2, y + T / 2, 14) },
  // Deco
  { id: "scallops", runs: true, category: "deco", label: "Scallops", tile: 48, offset: true, hRatio: 0.75, motif: (p, x, y, T) => p.arc(x + T / 2, y, T / 2 - 1, 0, Math.PI) },
  { id: "argyle", runs: true, category: "deco", label: "Argyle", tile: 48, hRatio: 1.4, motif: (p, x, y, T) => {
    const H = T * 1.4;
    p.poly([[x + T / 2, y + 4], [x + T - 4, y + H / 2], [x + T / 2, y + H - 4], [x + 4, y + H / 2]]);
  } },
  { id: "fans", category: "deco", label: "Fans", tile: 56, offset: true, motif: (p, x, y, T) => { for (const k of [0.18, 0.32]) p.arc(x + T / 2, y + T * 0.7, T * k, Math.PI * 1.15, Math.PI * 1.85); } },
  // Holidays
  { id: "snowflakes", category: "holidays", label: "Snowflakes", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; p.line(cx, cy, cx + 12 * Math.cos(a), cy + 12 * Math.sin(a)); }
  } },
  { id: "confetti", category: "holidays", label: "Confetti", tile: 48, motif: (p, x, y, T, _m, i, j) => {
    for (let k = 0; k < 2; k++) {
      const cx = x + 8 + rnd(i, j, k) * (T - 16), cy = y + 8 + rnd(j, i, k + 3) * (T - 16), a = rnd(i, j, k + 7) * Math.PI;
      p.line(cx - 5 * Math.cos(a), cy - 5 * Math.sin(a), cx + 5 * Math.cos(a), cy + 5 * Math.sin(a));
    }
  } },
  { id: "trees", category: "holidays", label: "Little trees", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    p.poly([[cx, cy - 14], [cx + 11, cy + 8], [cx - 11, cy + 8]]);
    p.line(cx, cy + 8, cx, cy + 14);
  } },
];

export const BG_PATTERNS: Array<{ id: string; category: BgCategory; label: string }> = PATTERNS.map(({ id, category, label }) => ({ id, category, label }));
const BY_ID = new Map(PATTERNS.map((p) => [p.id, p]));

export function patternCategory(id: string): BgCategory | null {
  return BY_ID.get(id)?.category ?? null;
}

export function hasBackground(bg: CardBackground | null | undefined): bg is CardBackground {
  return !!bg && bg.pattern !== "none" && BY_ID.has(bg.pattern);
}

export function parseBackground(v: unknown): CardBackground {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const pattern = typeof o.pattern === "string" && BY_ID.has(o.pattern) ? o.pattern : "none";
  const placement = BG_PLACEMENTS.some((p) => p.id === o.placement) ? (o.placement as BgPlacement) : NO_BACKGROUND.placement;
  const strength = BG_STRENGTHS.some((s) => s.id === o.strength) ? (o.strength as BgStrength) : NO_BACKGROUND.strength;
  return { pattern, placement, strength };
}

function tileSize(def: PatternDef, m: boolean): { T: number; TH: number } {
  const T = Math.round(def.tile * (m ? 1 : 1.25));
  return { T, TH: Math.round(T * (def.hRatio ?? 1)) };
}

/** Calls draw(x, y, T, i, j) for every tile over a w x h layer. */
function eachTile(def: PatternDef, T: number, TH: number, w: number, h: number, draw: (x: number, y: number, i: number, j: number) => void) {
  for (let j = -1; j * TH < h + TH; j++) {
    const shift = def.offset && j % 2 !== 0 ? T / 2 : 0;
    for (let i = -1; i * T < w + T; i++) draw(Math.round(i * T + shift), j * TH, i + 1000, j + 1000);
  }
}

/** The pattern tiled over a w x h layer (no placement, no clear spaces). */
export function patternLayer(id: string, strength: BgStrength, w: number, h: number): Uint8Array {
  const def = BY_ID.get(id);
  const m = strength === "medium";
  const pen = new Pen(w, h, m ? 3 : 2);
  if (!def) return pen.data;
  const { T, TH } = tileSize(def, m);
  eachTile(def, T, TH, w, h, (x, y, i, j) => def.motif(pen, x, y, T, m, i, j));
  return pen.data;
}

export interface Box { x: number; y: number; w: number; h: number }

/** Where the pattern may go, and its closing keyline. */
function inArea(bg: CardBackground, w: number, h: number, x: number, y: number): "pattern" | "key" | null {
  if (x < EDGE || y < EDGE || x >= w - EDGE || y >= h - EDGE) return null;
  if (bg.placement === "full") return "pattern";
  if (bg.placement === "border") {
    const d = Math.min(x - EDGE, y - EDGE, w - EDGE - 1 - x, h - EDGE - 1 - y);
    return d < BAND ? "pattern" : d < BAND + KEY ? "key" : null;
  }
  const cx = x < w / 2 ? EDGE : w - EDGE - 1, cy = y < h / 2 ? EDGE : h - EDGE - 1;
  return Math.hypot(x - cx, y - cy) < CORNER_R ? "pattern" : null;
}

/** Adds the background to a card's black dots, keeping `clear` boxes (words, logo, coupon) white. */
export function applyBackground(black: Uint8Array, w: number, h: number, bg: CardBackground, clear: Box[]): void {
  if (!hasBackground(bg)) return;
  const def = BY_ID.get(bg.pattern)!;
  const m = bg.strength === "medium";
  const keep = new Uint8Array(w * h);
  for (const b of clear) {
    const x0 = Math.max(0, Math.floor(b.x)), x1 = Math.min(w, Math.ceil(b.x + b.w));
    const y0 = Math.max(0, Math.floor(b.y)), y1 = Math.min(h, Math.ceil(b.y + b.h));
    for (let y = y0; y < y1; y++) keep.fill(1, y * w + x0, y * w + x1);
  }
  // 1 = pattern may go here, 2 = keyline.
  const area = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const a = inArea(bg, w, h, x, y);
      // The border's keyline always prints; only the pattern makes way for words.
      area[i] = a === "key" ? 2 : a === "pattern" && !keep[i] ? 1 : 0;
    }
  let { T, TH } = tileSize(def, m);
  const pen = new Pen(w, h, m ? 3 : 2);
  if (def.runs) {
    eachTile(def, T, TH, w, h, (x, y, i, j) => def.motif(pen, x, y, T, m, i, j));
  } else {
    // Separate shapes: each one whole or not at all.
    const place = (x: number, y: number, i: number, j: number, size = T) => {
      pen.buf = [];
      pen.off = false;
      def.motif(pen, x, y, size, m, i, j);
      const dots = pen.buf;
      pen.buf = null;
      if (!pen.off && dots.every((d) => area[d] === 1)) for (const d of dots) pen.data[d] = 1;
    };
    if (bg.placement === "border") {
      // A row of shapes down the middle of the band, evenly spaced.
      const size = Math.min(T, Math.floor((BAND - 4) / Math.max(1, def.hRatio ?? 1)));
      const mid = EDGE + BAND / 2;
      const runs: Array<[number, number, number, number]> = [
        [mid, mid, w - mid, mid], [mid, h - mid, w - mid, h - mid], // top, bottom
        [mid, mid, mid, h - mid], [w - mid, mid, w - mid, h - mid], // left, right
      ];
      runs.forEach(([x0, y0, x1, y1], k) => {
        const len = Math.hypot(x1 - x0, y1 - y0);
        const n = Math.max(1, Math.round(len / T));
        for (let q = k < 2 ? 0 : 1; q <= (k < 2 ? n : n - 1); q++) {
          const cx = x0 + ((x1 - x0) * q) / n, cy = y0 + ((y1 - y0) * q) / n;
          place(Math.round(cx - size / 2), Math.round(cy - size / 2), q + k * 100, k, size);
        }
      });
      T = size; TH = size;
    } else {
      eachTile(def, T, TH, w, h, (x, y, i, j) => place(x, y, i, j));
    }
  }
  const layer = pen.data;
  for (let i = 0; i < black.length; i++) {
    if (black[i]) continue;
    if (area[i] === 2 || (area[i] === 1 && layer[i])) black[i] = 1;
  }
}

/** Share of black dots in a layer, overall and in the darkest 100x100 spot. */
export function inkCoverage(layer: Uint8Array, w: number, h: number, win = 100): { overall: number; worst: number } {
  let total = 0;
  for (let i = 0; i < layer.length; i++) total += layer[i];
  let worst = 0;
  for (let y = 0; y + win <= h; y += win / 2)
    for (let x = 0; x + win <= w; x += win / 2) {
      let n = 0;
      for (let yy = y; yy < y + win; yy++) for (let xx = x; xx < x + win; xx++) n += layer[yy * w + xx];
      worst = Math.max(worst, n / (win * win));
    }
  return { overall: total / layer.length, worst };
}
