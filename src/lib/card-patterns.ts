// Background art for the thank-you card: thin, generic patterns drawn straight
// onto the 1-bit printer grid (no smoothing, no pictures), so they print
// cleanly on a thermal label. Rules from the print advisor (Dec 17, 2026):
// strokes and outlines only (no solid areas), 2-dot lines on Light and 3-dot
// on Medium, Light about 7% ink and never more than 18% in any 100x100 spot,
// nothing within EDGE dots of the label edge, and words never sit on a
// pattern (they get a clear space around them). Pure (no canvas): tested.
//
// Dec 18, 2026 (design + build advisors): 60 patterns in 10 kinds, stripes and
// waves follow the border band (mitred corners), edge line styles, and three
// ways to use them: one pattern, "Mix it up" (a different one on every card)
// and "Take turns" (the seller's picks, in order).
//
// Pattern ids are saved in settings: NEVER rename or remove one. A dropped
// pattern keeps its id in ALIASES so saved cards still print.

export type BgPlacement = "border" | "corners" | "full";
export type BgStrength = "light" | "medium";
export type BgFrame = "line" | "double" | "dashed" | "none";
export type BgMode = "one" | "random" | "rotate";

export interface CardBackground {
  /** Pattern id from BG_PATTERNS, or "none". In "random"/"rotate" mode, a
   *  real fallback id (older screens only know this field). */
  pattern: string;
  placement: BgPlacement;
  strength: BgStrength;
  /** Line closing the border band. Missing = "line". */
  frame?: BgFrame;
  /** Missing = "one". */
  mode?: BgMode;
  /** "rotate": the seller's picks, in the order tapped. */
  picks?: string[];
  /** "random": kinds to draw from; empty = every kind. */
  kinds?: BgCategory[];
}

export const MAX_PICKS = 12;

export const NO_BACKGROUND: CardBackground = { pattern: "none", placement: "border", strength: "light", frame: "line", mode: "one", picks: [], kinds: [] };

export const BG_CATEGORIES = [
  { id: "simple", label: "Simple" },
  { id: "retro", label: "Retro" },
  { id: "y2k", label: "Y2K" },
  { id: "western", label: "Western" },
  { id: "varsity", label: "Varsity" },
  { id: "flowers", label: "Flowers" },
  { id: "outdoors", label: "Outdoors" },
  { id: "nautical", label: "Nautical" },
  { id: "deco", label: "Deco" },
  // id kept from the first version ("Holidays"); only the words changed.
  { id: "holidays", label: "Celebrate" },
] as const;
export type BgCategory = (typeof BG_CATEGORIES)[number]["id"];

export const BG_PLACEMENTS: Array<{ id: BgPlacement; label: string; short: string }> = [
  { id: "border", label: "Border around the edge", short: "Border" },
  { id: "corners", label: "Corners only", short: "Corners" },
  { id: "full", label: "Whole card", short: "Whole card" },
];
export const BG_STRENGTHS: Array<{ id: BgStrength; label: string }> = [
  { id: "light", label: "Light" },
  { id: "medium", label: "Medium" },
];
export const BG_FRAMES: Array<{ id: BgFrame; label: string }> = [
  { id: "line", label: "Line" },
  { id: "double", label: "Double" },
  { id: "dashed", label: "Dashed" },
  { id: "none", label: "None" },
];
export const BG_MODES: Array<{ id: BgMode; label: string }> = [
  { id: "one", label: "One pattern" },
  { id: "random", label: "Mix it up" },
  { id: "rotate", label: "Take turns" },
];

/** Starter picks (look good in every placement). */
export const POPULAR = ["stars", "sparkles", "arrows", "rainbows", "tinyflowers", "scallops"];

/** Dots kept clear at the label's edge (labels drift about 1 mm). */
export const EDGE = 16;
/** Width of the border band. */
const BAND = 56;
/** Room kept for the line closing the border band. */
const KEY = 3;
/** Corner patch radius. */
const CORNER_R = 180;
/** Clear space around words, logo and coupon. */
export const KNOCKOUT_PAD = 20;

/** Old ids that were dropped from the picker, and what they print as now. */
const ALIASES: Record<string, string> = { twill: "diagonal" };

/** Draws onto a 1-bit layer with square "pen" stamps on whole dots. */
class Pen {
  /** While set, dots collect here (one motif) instead of going on the layer. */
  buf: number[] | null = null;
  /** A motif dot that fell off the layer. */
  off = false;
  /** Optional turn from band (u along, v across) to card dots. */
  xf: ((u: number, v: number) => [number, number]) | null = null;
  constructor(public w: number, public h: number, public sw: number, public data = new Uint8Array(w * h)) {}
  put(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) { this.off = true; return; }
    if (this.buf) this.buf.push(y * this.w + x);
    else this.data[y * this.w + x] = 1;
  }
  stamp(x: number, y: number, s = this.sw) {
    if (this.xf) [x, y] = this.xf(x, y);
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
  /** Filled round dot (small: never more than about 6 dots across). */
  dot(cx: number, cy: number, d: number) {
    if (this.xf) {
      // Inside the band: stamp the round dot as small squares at the turned centre.
      const [x, y] = this.xf(cx, cy);
      const xf = this.xf;
      this.xf = null;
      this.dot(x, y, d);
      this.xf = xf;
      return;
    }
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
  /** Runs that are a texture (stripes, grid): in the border they fill the whole
   *  band. Other runs draw one row down the middle of the band. */
  fill?: boolean;
  /** Middle of the drawn row, as a share of T (default: half the tile height). */
  rowY?: number;
  /** Height of the drawn row, as a share of T (default: the tile height). */
  rowH?: number;
  /** Looks thin or muddy here: "Mix it up" leaves it out (Take turns keeps a seller's pick). */
  weakIn?: BgPlacement[];
  /** Christmas-time only in "Mix it up" (Nov 15 to Jan 5). */
  seasonal?: boolean;
  motif: Motif;
}

const PI = Math.PI;
const star = (p: Pen, cx: number, cy: number, R: number) => {
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < 10; k++) {
    const a = -PI / 2 + (k * PI) / 5, r = k % 2 ? R * 0.42 : R;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  p.poly(pts);
};
const heart = (p: Pen, cx: number, cy: number, s: number) =>
  p.curve((t) => {
    const a = t * PI * 2;
    return [cx + (s / 16) * 16 * Math.sin(a) ** 3 * 0.6, cy - (s / 16) * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * 0.6];
  }, 48);
const ellipse = (p: Pen, cx: number, cy: number, a: number, b: number, rot = 0) =>
  p.curve((t) => {
    const u = a * Math.cos(t * 2 * PI), v = b * Math.sin(t * 2 * PI);
    return [cx + u * Math.cos(rot) - v * Math.sin(rot), cy + u * Math.sin(rot) + v * Math.cos(rot)];
  }, 40);
const sparkle4 = (p: Pen, cx: number, cy: number, R: number) => {
  const k = R * 0.22;
  p.poly([[cx, cy - R], [cx + k, cy - k], [cx + R, cy], [cx + k, cy + k], [cx, cy + R], [cx - k, cy + k], [cx - R, cy], [cx - k, cy - k]]);
};
/** Open leaf: two half-sine sides and a midrib. */
const leaf = (p: Pen, cx: number, cy: number, L: number, W: number, rot: number) => {
  const pt = (u: number, v: number): [number, number] => [cx + u * Math.cos(rot) - v * Math.sin(rot), cy + u * Math.sin(rot) + v * Math.cos(rot)];
  p.curve((t) => pt((t - 0.5) * L, W * Math.sin(PI * t)), 16);
  p.curve((t) => pt((t - 0.5) * L, -W * Math.sin(PI * t)), 16);
  p.line(...pt(-L / 2, 0), ...pt(L * 0.25, 0));
};
/** Same pseudo-random numbers on every print. */
const rnd = (i: number, j: number, k: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

const PATTERNS: PatternDef[] = [
  // ---------- Simple ----------
  { id: "dots", category: "simple", label: "Polka dots", tile: 48, offset: true, motif: (p, x, y, T, m) => p.dot(x + T / 2, y + T / 2, m ? 12 : 10) },
  { id: "pinstripe", runs: true, fill: true, category: "simple", label: "Pinstripe", tile: 26, motif: (p, x, y, T) => p.line(x, y, x, y + T) },
  { id: "diagonal", runs: true, fill: true, category: "simple", label: "Diagonal lines", tile: 36, motif: (p, x, y, T) => p.line(x, y + T, x + T, y) },
  { id: "grid", runs: true, fill: true, category: "simple", label: "Grid", tile: 44, motif: (p, x, y, T) => { p.line(x, y, x + T, y); p.line(x, y, x, y + T); } },
  { id: "crosshatch", runs: true, fill: true, category: "simple", label: "Crosshatch", tile: 60, motif: (p, x, y, T) => { p.line(x, y + T, x + T, y); p.line(x, y, x + T, y + T); } },
  { id: "plus", category: "simple", label: "Pluses", tile: 44, offset: true, motif: (p, x, y, T) => { const c = T / 2, r = T * 0.14; p.line(x + c - r, y + c, x + c + r, y + c); p.line(x + c, y + c - r, x + c, y + c + r); } },
  { id: "dotgrid", category: "simple", label: "Dot grid", tile: 24, weakIn: ["border"], motif: (p, x, y, T) => p.dot(x + T / 2, y + T / 2, 4) },
  { id: "plaid", runs: true, fill: true, category: "simple", label: "Plaid", tile: 96, weakIn: ["border"], motif: (p, x, y, T) => {
    for (const k of [0, 8]) { p.line(x, y + k, x + T, y + k); p.line(x + k, y, x + k, y + T); }
    for (let k = 0; k < T; k += 16) { p.stamp(x + k + 4, y + T / 2); p.stamp(x + T / 2, y + k + 4); }
  } },
  // ---------- Retro ----------
  { id: "waves", runs: true, category: "retro", label: "Waves", tile: 64, hRatio: 0.55, rowY: 0.27, rowH: 0.35, motif: (p, x, y, T) => p.curve((t) => [x + t * T, y + T * 0.27 + 8 * Math.sin(t * PI * 2)], 24) },
  { id: "rings", category: "retro", label: "Rings", tile: 56, offset: true, motif: (p, x, y, T) => p.arc(x + T / 2, y + T / 2, T * 0.25) },
  { id: "rainbows", category: "retro", label: "Rainbows", tile: 80, offset: true, motif: (p, x, y, T) => { for (const k of [0.16, 0.26]) p.arc(x + T / 2, y + T * 0.6, T * k, PI, PI * 2); } },
  { id: "groovy", runs: true, category: "retro", label: "Groovy", tile: 80, hRatio: 0.6, rowY: 0.26, rowH: 0.35, motif: (p, x, y, T) => { for (const d of [0, 9]) p.curve((t) => [x + t * T, y + T * 0.2 + d + T * 0.1 * Math.sin(t * PI * 2)], 32); } },
  { id: "atomic", category: "retro", label: "Atomic", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, r = T * 0.2;
    p.line(cx - r, cy, cx + r, cy); p.line(cx, cy - r, cx, cy + r);
    for (const a of [PI / 4, -PI / 4]) p.line(cx - r * 0.6 * Math.cos(a), cy - r * 0.6 * Math.sin(a), cx + r * 0.6 * Math.cos(a), cy + r * 0.6 * Math.sin(a));
    for (let k = 0; k < 4; k++) p.dot(cx + r * 1.25 * Math.cos((k * PI) / 2), cy + r * 1.25 * Math.sin((k * PI) / 2), 5);
  } },
  { id: "sunshine", category: "retro", label: "Sunshine", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, r = T * 0.11;
    p.arc(cx, cy, r);
    for (let k = 0; k < 8; k++) { const a = (k * PI) / 4; p.line(cx + r * 1.6 * Math.cos(a), cy + r * 1.6 * Math.sin(a), cx + r * 2.4 * Math.cos(a), cy + r * 2.4 * Math.sin(a)); }
  } },
  // ---------- Y2K ----------
  { id: "sparkles", category: "y2k", label: "Sparkles", tile: 64, offset: true, motif: (p, x, y, T) => { sparkle4(p, x + T * 0.45, y + T * 0.55, T * 0.2); sparkle4(p, x + T * 0.78, y + T * 0.24, T * 0.09); } },
  { id: "memphis", category: "y2k", label: "Memphis", tile: 56, offset: true, motif: (p, x, y, T, _m, i, j) => {
    const cx = x + T / 2, cy = y + T / 2, s = T * 0.18, k = (i * 2 + j) % 3;
    if (k === 0) p.poly([[cx, cy - s], [cx + s, cy + s * 0.8], [cx - s, cy + s * 0.8]]);
    else if (k === 1) p.arc(cx, cy, s * 0.8);
    else p.poly([[cx - s * 1.2, cy + s * 0.4], [cx - s * 0.6, cy - s * 0.4], [cx, cy + s * 0.4], [cx + s * 0.6, cy - s * 0.4], [cx + s * 1.2, cy + s * 0.4]], false);
  } },
  { id: "smiles", category: "y2k", label: "Smiles", tile: 72, offset: true, weakIn: ["border"], motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, r = T * 0.2;
    p.arc(cx, cy, r); p.dot(cx - r * 0.35, cy - r * 0.3, 4); p.dot(cx + r * 0.35, cy - r * 0.3, 4); p.arc(cx, cy, r * 0.55, PI * 0.2, PI * 0.8);
  } },
  { id: "butterflies", category: "y2k", label: "Butterflies", tile: 72, offset: true, weakIn: ["border"], motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, s = T / 72;
    for (const d of [-1, 1]) { ellipse(p, cx + d * 9 * s, cy - 5 * s, 8 * s, 6.5 * s, d * -0.5); ellipse(p, cx + d * 7 * s, cy + 7 * s, 5.5 * s, 4.5 * s, d * 0.5); }
    p.line(cx, cy - 8 * s, cx, cy + 11 * s);
  } },
  // ---------- Western ----------
  { id: "stars", category: "western", label: "Stars", tile: 72, offset: true, motif: (p, x, y, T) => star(p, x + T / 2, y + T / 2, T * 0.17) },
  { id: "stitch", runs: true, category: "western", label: "Stitching", tile: 28, rowH: 0.3, motif: (p, x, y, T) => { for (let k = 0; k < T; k += 14) p.line(x + k, y + T / 2, x + k + 7, y + T / 2); } },
  { id: "bandana", category: "western", label: "Bandana", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, r = T * 0.1;
    for (let k = 0; k < 4; k++) p.arc(cx + r * Math.cos((k * PI) / 2), cy + r * Math.sin((k * PI) / 2), r * 0.8);
    for (let k = 0; k < 8; k++) p.dot(cx + T * 0.3 * Math.cos((k * PI) / 4), cy + T * 0.3 * Math.sin((k * PI) / 4), 4);
  } },
  { id: "horseshoes", category: "western", label: "Horseshoes", tile: 64, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T * 0.52, r = T * 0.17, a0 = -PI / 2 + 0.75, a1 = PI * 1.5 - 0.75;
    p.arc(cx, cy, r, a0, a1);
    for (const a of [a0, a1]) { const ex = cx + r * Math.cos(a), ey = cy + r * Math.sin(a); p.line(ex - 3, ey, ex + 3, ey); }
  } },
  { id: "cactus", category: "western", label: "Cactus", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, s = T / 72, w = 4 * s;
    p.line(cx - w, cy + 14 * s, cx - w, cy - 10 * s); p.arc(cx, cy - 10 * s, w, PI, 2 * PI); p.line(cx + w, cy - 10 * s, cx + w, cy + 14 * s);
    p.poly([[cx - w, cy + 2 * s], [cx - 10 * s, cy + 2 * s], [cx - 10 * s, cy - 6 * s]], false);
    p.poly([[cx + w, cy - 2 * s], [cx + 10 * s, cy - 2 * s], [cx + 10 * s, cy - 9 * s]], false);
    p.line(cx - 13 * s, cy + 14 * s, cx + 13 * s, cy + 14 * s);
  } },
  { id: "lasso", runs: true, category: "western", label: "Lasso", tile: 48, hRatio: 0.8, rowY: 0.4, rowH: 0.5, motif: (p, x, y, T) => {
    const r = T * 0.22;
    p.curve((t) => [x + t * T - r * Math.sin(t * 2 * PI), y + T * 0.4 - r * Math.cos(t * 2 * PI)], 40);
  } },
  { id: "steps", runs: true, category: "western", label: "Desert steps", tile: 48, hRatio: 0.8, rowY: 0.26, rowH: 0.42, motif: (p, x, y, T) => {
    const u = T / 8, b = y + T * 0.45;
    p.poly([[x, b], [x, b - u], [x + u, b - u], [x + u, b - 2 * u], [x + 2 * u, b - 2 * u], [x + 2 * u, b - 3 * u], [x + 4 * u, b - 3 * u], [x + 4 * u, b - 2 * u], [x + 5 * u, b - 2 * u], [x + 5 * u, b - u], [x + 6 * u, b - u], [x + 6 * u, b], [x + 8 * u, b]], false);
  } },
  { id: "arrows", category: "western", label: "Arrows", tile: 64, offset: true, motif: (p, x, y, T) => {
    const y0 = y + T / 2, a = x + T * 0.12, b = x + T * 0.88;
    p.line(a, y0, b, y0);
    p.poly([[b - 8, y0 - 6], [b, y0], [b - 8, y0 + 6]], false);
    for (const d of [0, 6]) { p.line(a + d, y0, a + d - 5, y0 - 6); p.line(a + d, y0, a + d - 5, y0 + 6); }
  } },
  // ---------- Varsity ----------
  { id: "chevrons", runs: true, category: "varsity", label: "Chevrons", tile: 36, hRatio: 1.2, rowY: 0.22, rowH: 0.4, motif: (p, x, y, T) => p.poly([[x, y + 14], [x + T / 2, y + 2], [x + T, y + 14]], false) },
  { id: "pennants", category: "varsity", label: "Pennants", tile: 60, offset: true, motif: (p, x, y, T) => {
    p.line(x + T * 0.3, y + T * 0.15, x + T * 0.3, y + T * 0.9);
    p.poly([[x + T * 0.3, y + T * 0.2], [x + T * 0.3, y + T * 0.6], [x + T * 0.75, y + T * 0.4]]);
  } },
  { id: "checks", category: "varsity", label: "Checks", tile: 30, motif: (p, x, y, T, _m, i, j) => { if ((i + j) % 2 === 0) p.poly([[x + 3, y + 3], [x + T - 3, y + 3], [x + T - 3, y + T - 3], [x + 3, y + T - 3]]); } },
  { id: "collar", runs: true, category: "varsity", label: "Collar stripes", tile: 72, rowY: 0.195, rowH: 0.3, motif: (p, x, y, T) => { for (const k of [6, 14, 22]) p.line(x, y + k, x + T, y + k); } },
  { id: "diamonds", category: "varsity", label: "Diamonds", tile: 44, offset: true, motif: (p, x, y, T) => { const cx = x + T / 2, cy = y + T / 2; p.poly([[cx, cy - T * 0.26], [cx + T * 0.17, cy], [cx, cy + T * 0.26], [cx - T * 0.17, cy]]); } },
  { id: "bolts", category: "varsity", label: "Lightning", tile: 64, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, s = T / 64;
    p.poly([[cx + 3 * s, cy - 15 * s], [cx - 7 * s, cy + 2 * s], [cx, cy + 2 * s], [cx - 4 * s, cy + 15 * s], [cx + 8 * s, cy - 3 * s], [cx + 1 * s, cy - 3 * s]]);
  } },
  { id: "shields", category: "varsity", label: "Shields", tile: 64, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, s = T / 64;
    p.poly([[cx - 10 * s, cy + 1 * s], [cx - 10 * s, cy - 12 * s], [cx + 10 * s, cy - 12 * s], [cx + 10 * s, cy + 1 * s]], false);
    p.curve((t) => [cx - 10 * s + 20 * s * t, cy + 1 * s + 13 * s * Math.sin(PI * t)], 20);
  } },
  // ---------- Flowers ----------
  { id: "tinyflowers", category: "flowers", label: "Ditsy floral", tile: 56, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    for (let k = 0; k < 5; k++) { const a = -PI / 2 + (k * 2 * PI) / 5; ellipse(p, cx + 7 * Math.cos(a), cy + 7 * Math.sin(a), 5.5, 3.5, a); }
  } },
  { id: "daisies", category: "flowers", label: "Daisies", tile: 76, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    for (let k = 0; k < 6; k++) { const a = (k * PI) / 3; ellipse(p, cx + 9 * Math.cos(a), cy + 9 * Math.sin(a), 5, 3, a); }
    p.dot(cx, cy, 4);
  } },
  { id: "vine", runs: true, category: "flowers", label: "Vine", tile: 80, hRatio: 0.8, rowY: 0.4, rowH: 0.42, motif: (p, x, y, T) => {
    const yy = (t: number) => y + T * 0.4 + 7 * Math.sin(t * PI * 2);
    p.curve((t) => [x + t * T, yy(t)], 24);
    const L = T * 0.2, W = Math.max(5, T * 0.07);
    for (const t of [0.25, 0.75]) {
      const d = t < 0.5 ? -1 : 1, rot = d * PI * 0.25;
      leaf(p, x + t * T + (L / 2) * Math.cos(rot), yy(t) + (L / 2) * Math.sin(rot), L, W, rot);
    }
  } },
  { id: "tulips", category: "flowers", label: "Tulips", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, s = T / 72;
    p.poly([[cx - 8 * s, cy - 2 * s], [cx - 8 * s, cy - 12 * s], [cx - 3 * s, cy - 7 * s], [cx, cy - 13 * s], [cx + 3 * s, cy - 7 * s], [cx + 8 * s, cy - 12 * s], [cx + 8 * s, cy - 2 * s]], false);
    p.arc(cx, cy - 2 * s, 8 * s, 0, PI);
    p.line(cx, cy + 6 * s, cx, cy + 16 * s); p.line(cx, cy + 14 * s, cx + 7 * s, cy + 8 * s);
  } },
  { id: "leaves", category: "flowers", label: "Leaves", tile: 56, offset: true, motif: (p, x, y, T, _m, i, j) => leaf(p, x + T / 2, y + T / 2, T * 0.46, T * 0.13, (i + j) % 2 ? -PI / 4 : -PI * 0.75) },
  { id: "rosebuds", category: "flowers", label: "Rosebuds", tile: 64, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T * 0.42, R = T * 0.2;
    p.curve((t) => { const a = t * PI * 3.5; return [cx + R * (0.2 + 0.8 * t) * Math.cos(a), cy + R * (0.2 + 0.8 * t) * Math.sin(a)]; }, 48);
    // A stem with two open leaf strokes (small closed leaves print as blobs).
    p.line(cx, cy + R * 1.05, cx, cy + R * 2);
    p.line(cx, cy + R * 1.55, cx - R * 0.75, cy + R * 1.15);
    p.line(cx, cy + R * 1.8, cx + R * 0.75, cy + R * 1.4);
  } },
  // ---------- Outdoors ----------
  { id: "trees", category: "outdoors", label: "Little trees", tile: 72, offset: true, seasonal: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    p.poly([[cx, cy - 14], [cx + 11, cy + 8], [cx - 11, cy + 8]]);
    p.line(cx, cy + 8, cx, cy + 14);
  } },
  { id: "mountains", runs: true, category: "outdoors", label: "Mountains", tile: 72, hRatio: 0.6, rowY: 0.26, rowH: 0.42, motif: (p, x, y, T) => {
    const b = y + T * 0.45;
    p.poly([[x, b], [x + T * 0.3, b - T * 0.3], [x + T * 0.42, b - T * 0.18], [x + T * 0.62, b - T * 0.38], [x + T, b]], false);
    p.poly([[x + T * 0.53, b - T * 0.26], [x + T * 0.58, b - T * 0.22], [x + T * 0.62, b - T * 0.27], [x + T * 0.66, b - T * 0.22], [x + T * 0.71, b - T * 0.26]], false);
  } },
  { id: "nightsky", category: "outdoors", label: "Moon & stars", tile: 72, offset: true, motif: (p, x, y, T, _m, i, j) => {
    const cx = x + T / 2, cy = y + T / 2, R = T * 0.17;
    if ((i + j) % 2) { sparkle4(p, cx, cy, T * 0.14); p.dot(cx + T * 0.25, cy - T * 0.22, 4); return; }
    p.arc(cx, cy, R, PI / 3, (5 * PI) / 3); p.arc(cx + R * 0.5, cy, R * 0.866, PI / 2, (3 * PI) / 2);
  } },
  { id: "mushrooms", category: "outdoors", label: "Mushrooms", tile: 64, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T * 0.48, R = T * 0.2;
    p.arc(cx, cy, R, PI, 2 * PI); p.line(cx - R, cy, cx + R, cy);
    p.poly([[cx - R * 0.35, cy], [cx - R * 0.4, cy + R * 0.85], [cx + R * 0.4, cy + R * 0.85], [cx + R * 0.35, cy]], false);
    p.dot(cx - R * 0.4, cy - R * 0.45, 4); p.dot(cx + R * 0.3, cy - R * 0.6, 4);
  } },
  // ---------- Nautical ----------
  { id: "anchors", category: "nautical", label: "Anchors", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, s = T / 72;
    p.arc(cx, cy - 12 * s, 4.5 * s); p.line(cx, cy - 7.5 * s, cx, cy + 14 * s); p.line(cx - 7 * s, cy - 4 * s, cx + 7 * s, cy - 4 * s);
    p.arc(cx, cy + 2 * s, 12 * s, PI * 0.15, PI * 0.85);
  } },
  { id: "sailboats", category: "nautical", label: "Sailboats", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, s = T / 72;
    p.poly([[cx - 13 * s, cy + 6 * s], [cx + 13 * s, cy + 6 * s], [cx + 8 * s, cy + 13 * s], [cx - 8 * s, cy + 13 * s]]);
    p.line(cx - 1 * s, cy + 6 * s, cx - 1 * s, cy - 15 * s); p.poly([[cx + 2 * s, cy - 13 * s], [cx + 2 * s, cy + 2 * s], [cx + 12 * s, cy + 2 * s]]);
  } },
  { id: "breton", runs: true, fill: true, category: "nautical", label: "Sailor stripes", tile: 32, motif: (p, x, y, T) => p.line(x, y + T / 2, x + T, y + T / 2) },
  { id: "gulls", category: "nautical", label: "Gulls", tile: 64, offset: true, motif: (p, x, y, T) => { const cx = x + T / 2, cy = y + T / 2, r = T * 0.12; p.arc(cx - r, cy, r, PI * 1.05, PI * 1.9); p.arc(cx + r, cy, r, PI * 1.1, PI * 1.95); } },
  { id: "fish", category: "nautical", label: "Fish", tile: 64, offset: true, motif: (p, x, y, T) => {
    const cx = x + T * 0.45, cy = y + T / 2;
    ellipse(p, cx, cy, T * 0.17, T * 0.1); p.poly([[cx + T * 0.17, cy], [cx + T * 0.3, cy - T * 0.09], [cx + T * 0.3, cy + T * 0.09]]); p.dot(cx - T * 0.08, cy - T * 0.02, 4);
  } },
  // ---------- Deco ----------
  { id: "scallops", runs: true, category: "deco", label: "Scallops", tile: 48, offset: true, hRatio: 0.75, rowY: 0.25, rowH: 0.55, motif: (p, x, y, T) => p.arc(x + T / 2, y, T / 2 - 1, 0, PI) },
  { id: "argyle", runs: true, category: "deco", label: "Argyle", tile: 48, hRatio: 1.4, motif: (p, x, y, T) => {
    const H = T * 1.4;
    p.poly([[x + T / 2, y + 4], [x + T - 4, y + H / 2], [x + T / 2, y + H - 4], [x + 4, y + H / 2]]);
  } },
  { id: "fans", category: "deco", label: "Fans", tile: 56, offset: true, motif: (p, x, y, T) => { for (const k of [0.18, 0.32]) p.arc(x + T / 2, y + T * 0.7, T * k, PI * 1.15, PI * 1.85); } },
  { id: "quatrefoil", category: "deco", label: "Quatrefoil", tile: 56, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2, r = T * 0.11;
    p.arc(cx + r, cy, r, -PI / 2, PI / 2); p.arc(cx, cy + r, r, 0, PI); p.arc(cx - r, cy, r, PI / 2, PI * 1.5); p.arc(cx, cy - r, r, PI, PI * 2);
  } },
  { id: "arches", category: "deco", label: "Arches", tile: 64, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, b = y + T * 0.78;
    for (const w of [T * 0.26, T * 0.14]) { const top = y + T * 0.22 + (T * 0.26 - w) * 0.9 + w; p.line(cx - w, b, cx - w, top); p.arc(cx, top, w, PI, 2 * PI); p.line(cx + w, top, cx + w, b); }
  } },
  { id: "pearls", runs: true, category: "deco", label: "Pearls", tile: 26, hRatio: 3, rowY: 1.5, rowH: 0.5, motif: (p, x, y, T) => p.arc(x + T / 2, y + T * 1.5, T * 0.22) },
  // ---------- Celebrate ----------
  { id: "hearts", category: "holidays", label: "Hearts", tile: 64, offset: true, motif: (p, x, y, T) => heart(p, x + T / 2, y + T / 2, 18) },
  { id: "snowflakes", category: "holidays", label: "Snowflakes", tile: 72, offset: true, seasonal: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T / 2;
    for (let k = 0; k < 6; k++) {
      const a = (k * PI) / 3, px = cx + 7.2 * Math.cos(a), py = cy + 7.2 * Math.sin(a);
      p.line(cx, cy, cx + 12 * Math.cos(a), cy + 12 * Math.sin(a));
      for (const d of [-0.61, 0.61]) p.line(px, py, px + 4 * Math.cos(a + d), py + 4 * Math.sin(a + d));
    }
  } },
  { id: "confetti", category: "holidays", label: "Confetti", tile: 56, motif: (p, x, y, T, _m, i, j) => {
    for (let k = 0; k < 2; k++) {
      const cx = x + 10 + rnd(i, j, k) * (T - 20), cy = y + 10 + rnd(j, i, k + 3) * (T - 20), a = rnd(i, j, k + 7) * PI;
      const kind = Math.floor(rnd(i, j, k + 5) * 3);
      if (kind === 0) p.arc(cx, cy, 6);
      else if (kind === 1) p.poly([0, 1, 2].map((q) => [cx + 7 * Math.cos(a + (q * 2 * PI) / 3), cy + 7 * Math.sin(a + (q * 2 * PI) / 3)] as [number, number]));
      else p.curve((t) => [cx - 6 + 12 * t, cy + 4 * Math.sin(t * 2 * PI)], 12);
    }
  } },
  { id: "balloons", category: "holidays", label: "Balloons", tile: 72, offset: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T * 0.4, R = T * 0.15;
    ellipse(p, cx, cy, R * 0.85, R); p.poly([[cx, cy + R], [cx - 3, cy + R + 4], [cx + 3, cy + R + 4]]);
    p.curve((t) => [cx + 3 * Math.sin(t * PI * 2), cy + R + 4 + t * T * 0.2], 12);
  } },
  { id: "gifts", category: "holidays", label: "Gifts", tile: 64, offset: true, seasonal: true, motif: (p, x, y, T) => {
    const cx = x + T / 2, cy = y + T * 0.55, s = T * 0.16;
    p.poly([[cx - s, cy - s], [cx + s, cy - s], [cx + s, cy + s], [cx - s, cy + s]]); p.line(cx, cy - s, cx, cy + s);
    p.poly([[cx - 7, cy - s - 7], [cx, cy - s], [cx + 7, cy - s - 7]], false);
  } },
  { id: "bunting", runs: true, category: "holidays", label: "Bunting", tile: 72, hRatio: 0.75, rowY: 0.2, rowH: 0.4, motif: (p, x, y, T) => {
    const yy = (t: number) => y + T * 0.08 + T * 0.1 * Math.sin(t * PI);
    p.curve((t) => [x + t * T, yy(t)], 20);
    for (const t of [0.25, 0.75]) { const fx = x + t * T, fy = yy(t); p.poly([[fx - T * 0.1, fy], [fx + T * 0.1, fy], [fx, fy + T * 0.2]]); }
  } },
];

export const BG_PATTERNS: Array<{ id: string; category: BgCategory; label: string }> = PATTERNS.map(({ id, category, label }) => ({ id, category, label }));
const BY_ID = new Map(PATTERNS.map((p) => [p.id, p]));
const CATEGORY_IDS = new Set<string>(BG_CATEGORIES.map((c) => c.id));

export function patternCategory(id: string): BgCategory | null {
  return BY_ID.get(id)?.category ?? null;
}
export function patternLabel(id: string): string {
  return BY_ID.get(id)?.label ?? "Plain";
}
/** A saved id as it prints now (dropped ids map to their replacement; unknown = null). */
function knownId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const id = ALIASES[v] ?? v;
  return BY_ID.has(id) ? id : null;
}

/** One pattern ready to print (mode "one" with a real pattern). */
export function hasBackground(bg: CardBackground | null | undefined): bg is CardBackground {
  return !!bg && (bg.mode ?? "one") === "one" && bg.pattern !== "none" && BY_ID.has(bg.pattern);
}

/** Christmas-time patterns join "Mix it up" from Nov 15 to Jan 5. */
export function inHolidaySeason(d: Date): boolean {
  const m = d.getMonth(), day = d.getDate();
  return (m === 10 && day >= 15) || m === 11 || (m === 0 && day <= 5);
}

/** The patterns a setting prints from (empty = background off). */
export function backgroundPool(bg: CardBackground | null | undefined, date: Date = new Date()): string[] {
  if (!bg) return [];
  const mode = bg.mode ?? "one";
  if (mode === "rotate") return (bg.picks ?? []).filter((id) => BY_ID.has(id));
  if (mode === "random") {
    const kinds = new Set<string>((bg.kinds ?? []).filter((k) => CATEGORY_IDS.has(k)));
    const ok = (p: PatternDef) => !(p.weakIn ?? []).includes(bg.placement) && (!p.seasonal || inHolidaySeason(date));
    const pool = PATTERNS.filter((p) => ok(p) && (kinds.size === 0 || kinds.has(p.category))).map((p) => p.id);
    return pool.length ? pool : PATTERNS.filter(ok).map((p) => p.id);
  }
  return bg.pattern !== "none" && BY_ID.has(bg.pattern) ? [bg.pattern] : [];
}

export function isBackgroundOn(bg: CardBackground | null | undefined): boolean {
  return backgroundPool(bg).length > 0;
}

/** One card's background: the setting with a single pattern. */
export function resolveBackground(bg: CardBackground, id: string): CardBackground {
  return { pattern: BY_ID.has(id) ? id : "none", placement: bg.placement, strength: bg.strength, frame: bg.frame ?? "line", mode: "one", picks: [], kinds: [] };
}

/** Patterns for n cards in a row. Take turns goes on from `last`; Mix it up
 *  uses every pattern once before any repeats. Never the same one twice in a
 *  row (unless only one pattern is chosen). */
export function planBackgrounds(bg: CardBackground, n: number, last: string | null, rng: () => number = Math.random, date: Date = new Date()): { ids: string[]; last: string | null } {
  const pool = backgroundPool(bg, date);
  if (n <= 0) return { ids: [], last };
  if (!pool.length) return { ids: Array(n).fill("none"), last };
  const mode = bg.mode ?? "one";
  const ids: string[] = [];
  if (mode === "rotate") {
    const start = pool.indexOf(last ?? "") + 1;
    for (let k = 0; k < n; k++) ids.push(pool[(start + k) % pool.length]);
  } else if (mode === "random") {
    let bag: string[] = [];
    let prev = last;
    for (let k = 0; k < n; k++) {
      if (!bag.length) {
        bag = [...pool];
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
      }
      if (bag[0] === prev && bag.length > 1) {
        const j = 1 + Math.floor(rng() * (bag.length - 1));
        [bag[0], bag[j]] = [bag[j], bag[0]];
      }
      prev = bag.shift()!;
      ids.push(prev);
    }
  } else {
    for (let k = 0; k < n; k++) ids.push(pool[0]);
  }
  return { ids, last: ids[ids.length - 1] };
}

export function parseBackground(v: unknown): CardBackground {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  let pattern = knownId(o.pattern) ?? "none";
  const placement = BG_PLACEMENTS.some((p) => p.id === o.placement) ? (o.placement as BgPlacement) : NO_BACKGROUND.placement;
  const strength = BG_STRENGTHS.some((s) => s.id === o.strength) ? (o.strength as BgStrength) : NO_BACKGROUND.strength;
  const frame = BG_FRAMES.some((f) => f.id === o.frame) ? (o.frame as BgFrame) : "line";
  const mode = BG_MODES.some((m) => m.id === o.mode) ? (o.mode as BgMode) : "one";
  const picks: string[] = [];
  for (const p of Array.isArray(o.picks) ? o.picks : []) {
    const id = knownId(p);
    if (id && !picks.includes(id) && picks.length < MAX_PICKS) picks.push(id);
  }
  const kinds: BgCategory[] = [];
  for (const k of Array.isArray(o.kinds) ? o.kinds : []) if (typeof k === "string" && CATEGORY_IDS.has(k) && !kinds.includes(k as BgCategory)) kinds.push(k as BgCategory);
  const out: CardBackground = { pattern, placement, strength, frame, mode, picks, kinds };
  // Keep `pattern` a real one while a mode is on, for screens that only know it.
  if (mode !== "one" && pattern === "none") {
    pattern = backgroundPool(out)[0] ?? "none";
    out.pattern = pattern;
  }
  return out;
}

/** Card padding when a pattern is on (the border takes room from every edge). */
export function contentPad(bg: CardBackground | null | undefined, normal: number): number {
  if (!bg || bg.placement !== "border" || !isBackgroundOn(bg)) return normal;
  return EDGE + BAND + KEY + 30;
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
  const def = BY_ID.get(knownId(id) ?? "");
  const m = strength === "medium";
  const pen = new Pen(w, h, m ? 3 : 2);
  if (!def) return pen.data;
  const { T, TH } = tileSize(def, m);
  eachTile(def, T, TH, w, h, (x, y, i, j) => def.motif(pen, x, y, T, m, i, j));
  return pen.data;
}

const swatches = new Map<string, Uint8Array>();
/** A small square of the pattern for the picker (kept, so tabs switch fast). */
export function swatchLayer(id: string, strength: BgStrength, size: number): Uint8Array {
  const key = `${id}|${strength}|${size}`;
  let s = swatches.get(key);
  if (!s) {
    s = patternLayer(id, strength, size, size);
    if (swatches.size > 300) swatches.clear();
    swatches.set(key, s);
  }
  return s;
}

export interface Box { x: number; y: number; w: number; h: number }

/** Border side a dot belongs to (0 top, 1 right, 2 bottom, 3 left): nearest edge, so sides meet on the diagonal. */
function sideOf(w: number, h: number, x: number, y: number): number {
  const d = [y - EDGE, w - EDGE - 1 - x, h - EDGE - 1 - y, x - EDGE];
  let k = 0;
  for (let q = 1; q < 4; q++) if (d[q] < d[k]) k = q;
  return k;
}

/** Where the pattern may go (1) and the edge line (2), per placement + frame. Same for every card: kept. */
const areas = new Map<string, Uint8Array>();
function baseArea(placement: BgPlacement, frame: BgFrame, w: number, h: number): Uint8Array {
  const key = `${placement}|${placement === "border" ? frame : ""}|${w}x${h}`;
  const hit = areas.get(key);
  if (hit) return hit;
  const a = new Uint8Array(w * h);
  for (let y = EDGE; y < h - EDGE; y++)
    for (let x = EDGE; x < w - EDGE; x++) {
      const i = y * w + x;
      if (placement === "full") { a[i] = 1; continue; }
      if (placement === "corners") {
        const cx = x < w / 2 ? EDGE : w - EDGE - 1, cy = y < h / 2 ? EDGE : h - EDGE - 1;
        if ((x - cx) ** 2 + (y - cy) ** 2 < CORNER_R * CORNER_R) a[i] = 1;
        continue;
      }
      const d = Math.min(x - EDGE, y - EDGE, w - EDGE - 1 - x, h - EDGE - 1 - y);
      if (d < BAND) { a[i] = 1; continue; }
      const k = d - BAND;
      if (frame === "line" && k < KEY) a[i] = 2;
      else if (frame === "double" && (k < 2 || (k >= 6 && k < 8))) a[i] = 2;
      else if (frame === "dashed" && k < KEY) {
        const s = sideOf(w, h, x, y);
        const along = s === 0 || s === 2 ? x - EDGE : y - EDGE;
        if (along % 20 < 12) a[i] = 2;
      }
    }
  if (areas.size > 8) areas.clear();
  areas.set(key, a);
  return a;
}

let scratch = new Uint8Array(0);

/** Adds one card's background to its black dots, keeping `clear` boxes (words, logo, coupon) white.
 *  `bg` is one card's pattern (resolveBackground for Mix it up / Take turns). */
export function applyBackground(black: Uint8Array, w: number, h: number, bg: CardBackground, clear: Box[]): void {
  if (!hasBackground(bg)) return;
  const def = BY_ID.get(bg.pattern)!;
  const m = bg.strength === "medium";
  const base = baseArea(bg.placement, bg.frame ?? "line", w, h);
  if (scratch.length !== w * h) scratch = new Uint8Array(w * h);
  const keep = scratch;
  keep.fill(0);
  for (const b of clear) {
    const x0 = Math.max(0, Math.floor(b.x)), x1 = Math.min(w, Math.ceil(b.x + b.w));
    const y0 = Math.max(0, Math.floor(b.y)), y1 = Math.min(h, Math.ceil(b.y + b.h));
    if (x1 > x0) for (let y = y0; y < y1; y++) keep.fill(1, y * w + x0, y * w + x1);
  }
  const ok = (d: number) => base[d] === 1 && !keep[d];
  const { T, TH } = tileSize(def, m);
  const pen = new Pen(w, h, m ? 3 : 2);
  if (bg.placement === "border") {
    // Each side drawn along the band (u along, v across), so stripes and
    // waves follow the edge; sides meet on the diagonal like a picture frame.
    const sides: Array<{ L: number; xf: (u: number, v: number) => [number, number] }> = [
      { L: w - 2 * EDGE, xf: (u, v) => [EDGE + u, EDGE + v] },
      { L: h - 2 * EDGE, xf: (u, v) => [w - EDGE - 1 - v, EDGE + u] },
      { L: w - 2 * EDGE, xf: (u, v) => [w - EDGE - 1 - u, h - EDGE - 1 - v] },
      { L: h - 2 * EDGE, xf: (u, v) => [EDGE + v, h - EDGE - 1 - u] },
    ];
    if (def.runs) {
      sides.forEach((side, k) => {
        pen.buf = [];
        pen.xf = side.xf;
        if (def.fill) {
          const n = Math.max(1, Math.round(side.L / T)), Tu = side.L / n, Th = Tu * (def.hRatio ?? 1);
          for (let j = -1; j * Th < BAND + Th; j++) {
            const shift = def.offset && j % 2 !== 0 ? Tu / 2 : 0;
            for (let i = -1; i <= n; i++) def.motif(pen, i * Tu + shift, j * Th, Tu, m, i + 1000, j + 1000);
          }
        } else {
          // One row down the middle of the band, smaller if it wouldn't fit.
          const rowH = def.rowH ?? def.hRatio ?? 1, rowY = def.rowY ?? (def.hRatio ?? 1) / 2;
          const T1 = T * Math.min(1, (BAND - 6) / (rowH * T));
          const n = Math.max(1, Math.round(side.L / T1)), Tu = side.L / n;
          for (let i = -1; i <= n; i++) def.motif(pen, i * Tu, BAND / 2 - rowY * Tu, Tu, m, i + 1000, 1000);
        }
        const dots = pen.buf;
        pen.buf = null;
        pen.xf = null;
        for (const d of dots) if (ok(d) && sideOf(w, h, d % w, Math.floor(d / w)) === k) pen.data[d] = 1;
      });
    } else {
      // A row of upright shapes down the middle of the band, evenly spaced.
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
          placeShape(pen, def, Math.round(cx - size / 2), Math.round(cy - size / 2), size, m, q + k * 100, k, ok);
        }
      });
    }
  } else if (def.runs) {
    eachTile(def, T, TH, w, h, (x, y, i, j) => def.motif(pen, x, y, T, m, i, j));
  } else {
    eachTile(def, T, TH, w, h, (x, y, i, j) => placeShape(pen, def, x, y, T, m, i, j, ok));
  }
  const layer = pen.data;
  for (let i = 0; i < black.length; i++) {
    if (black[i]) continue;
    if (base[i] === 2 || (layer[i] && ok(i))) black[i] = 1;
  }
}

/** Separate shapes: each one whole or not at all. */
function placeShape(pen: Pen, def: PatternDef, x: number, y: number, size: number, m: boolean, i: number, j: number, ok: (d: number) => boolean) {
  pen.buf = [];
  pen.off = false;
  def.motif(pen, x, y, size, m, i, j);
  const dots = pen.buf;
  pen.buf = null;
  if (!pen.off && dots.every(ok)) for (const d of dots) pen.data[d] = 1;
}

/** Share of black dots in a layer, overall and in the darkest win x win spot (half-window steps). */
export function inkCoverage(layer: Uint8Array, w: number, h: number, win = 100): { overall: number; worst: number } {
  // Summed-area table: any window's count in four reads.
  const W1 = w + 1;
  const sat = new Uint32Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += layer[y * w + x];
      sat[(y + 1) * W1 + x + 1] = sat[y * W1 + x + 1] + row;
    }
  }
  const total = sat[h * W1 + w];
  let worst = 0;
  for (let y = 0; y + win <= h; y += win / 2)
    for (let x = 0; x + win <= w; x += win / 2) {
      const n = sat[(y + win) * W1 + x + win] - sat[y * W1 + x + win] - sat[(y + win) * W1 + x] + sat[y * W1 + x];
      worst = Math.max(worst, n / (win * win));
    }
  return { overall: total / layer.length, worst };
}
