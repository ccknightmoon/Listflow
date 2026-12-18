// Draws a thank-you card at the thermal printer's own dot size (4x6 in at
// 203 dpi = 812 x 1218) and turns it into pure black and white, so the
// preview on screen is exactly what prints. Browser only (canvas).

import { toBlackWhite, trimWhite, type BwResult } from "@/lib/logo-bw";
import { buildBitPdf, type BitPage, type PaperSize } from "@/lib/pdf-1bit";
import type { CardContent, CardFont, CardLayout, LogoSettings } from "@/lib/thank-you-card";
import { applyBackground, contentPad, hasBackground, KNOCKOUT_PAD, type Box, type CardBackground } from "@/lib/card-patterns";

/** " of $25+" style minimum-spend words for the coupon box ("" when there is no minimum). */
function minLabel(minSpend: number, lead: string): string {
  return minSpend > 0 ? `${lead}$${Number.isInteger(minSpend) ? minSpend : minSpend.toFixed(2)}+` : "";
}

export const CARD_W = 812;
export const CARD_H = 1218;
const BASE_PAD = 40;
// Set by renderCard for each card: a border pattern takes room from every edge.
let PAD = BASE_PAD;
let INNER = CARD_W - PAD * 2;

const FONTS: Record<CardFont, string> = {
  clean: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  classic: 'Georgia, "Times New Roman", serif',
  typewriter: '"American Typewriter", "Courier New", Courier, monospace',
};

/** Smallest sizes text shrinks to when a card is too full (printer dots). */
const MIN_HEADLINE = 40;
const MIN_TEXT = 24;
const MIN_SMALL = 20;
/** A logo never shrinks below this when it has to make room. */
const MIN_LOGO_FIT = 120;

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("That picture couldn't be opened."));
    img.src = src;
  });
}

/** Shrinks a picked file to at most maxSide px and returns a data URL
 *  (PNG keeps see-through backgrounds; photos become JPEG to stay small). */
export async function fileToLogoSrc(file: File, maxSide: number, maxChars: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = canvas(w, h);
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    let out = c.toDataURL("image/png");
    if (out.length > maxChars || file.type === "image/jpeg") {
      const j = canvas(w, h);
      const ctx = j.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(c, 0, 0);
      out = j.toDataURL("image/jpeg", 0.85);
    }
    if (out.length > maxChars) throw new Error("That picture is too big. Try a smaller logo file.");
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The logo in black and white, fitted into a box, blank edges trimmed. */
export function logoBits(img: HTMLImageElement, logo: LogoSettings, maxW: number, maxH: number): BwResult {
  const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
  const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = canvas(w, h);
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  return trimWhite(toBlackWhite(data, w, h, logo));
}

/** A word wider than the line is cut into pieces that fit (never mid-character). */
function splitLong(ctx: CanvasRenderingContext2D, word: string, maxW: number): string[] {
  if (ctx.measureText(word).width <= maxW) return [word];
  const chars = typeof Intl !== "undefined" && "Segmenter" in Intl
    ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(word)].map((x) => x.segment)
    : [...word];
  const out: string[] = [];
  let cur = "";
  for (const ch of chars) {
    if (cur && ctx.measureText(cur + ch).width > maxW) { out.push(cur); cur = ch; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean).flatMap((w) => splitLong(ctx, w, maxW))) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width <= maxW || !line) line = t;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
  }
  return lines;
}

type Block =
  | { k: "logo"; bits: BwResult; align: "center" | "left"; gap: number }
  | { k: "text"; text: string; size: number; bold?: boolean; gap: number; align?: "center" | "left"; label?: string }
  | { k: "coupon"; big: boolean; percent: number; code: string; minSpend: number; gap: number }
  | { k: "row"; bits: BwResult | null; text: string; size: number; gap: number };

export interface RenderInput {
  layout: CardLayout;
  font: CardFont;
  content: CardContent;
  /** Logo already in black and white (see logoBits) or null. */
  logo: BwResult | null;
  /** Letter size for the note and small lines (1 = normal). */
  textScale?: number;
  /** Headline size (1 = normal). */
  headlineScale?: number;
  /** Bolder note and small lines. */
  bold?: boolean;
  /** Background art (none when missing). */
  background?: CardBackground | null;
}

/** Logo box for a layout (callers make logoBits with this). `height` in printer dots. */
export function logoBox(layout: CardLayout, height: number, background?: CardBackground | null): { w: number; h: number } {
  const h = height;
  const INNER = CARD_W - contentPad(background, BASE_PAD) * 2;
  if (layout === "bigCoupon") return { w: Math.round(INNER * 0.45), h: Math.round(h * 0.8) };
  if (layout === "minimal") return { w: INNER, h: Math.round(h * 0.75) };
  return { w: INNER, h };
}

/** Repeats a divider pattern to about 60% of the card width. */
function dividerLine(ctx: CanvasRenderingContext2D, r: RenderInput, pattern: string, size: number): string {
  ctx.font = fontFor(r, size);
  const unit = pattern.trim();
  const target = INNER * 0.6;
  let line = unit;
  for (let i = 0; i < 40 && ctx.measureText(`${line}  ${unit}`).width <= target; i++) line = `${line}  ${unit}`;
  return line;
}

function blocksFor(r: RenderInput, f: number, logo: BwResult | null, ctx: CanvasRenderingContext2D, gf = 1): { top: Block[]; bottom: Block[] } {
  const c = r.content;
  const top: Block[] = [];
  const bottom: Block[] = [];
  const ts = r.textScale ?? 1;
  const hs = r.headlineScale ?? 1;
  const b = !!r.bold;
  // Headline follows its own size; everything else follows the letter size.
  // When the card is too full, f shrinks both, never under the minimums.
  const h = (n: number) => Math.max(MIN_HEADLINE, Math.round(n * hs * f));
  const t = (n: number) => Math.max(MIN_TEXT, Math.round(n * ts * f));
  const sm = (n: number) => Math.max(MIN_SMALL, Math.round(n * ts * f));
  const s = (n: number) => Math.round(n * Math.max(ts, hs) * f * gf);
  if (c.topLine) top.push({ k: "text", text: c.topLine, size: sm(28), bold: true, gap: 0 });
  const g0 = (n: number) => (top.length ? s(n) : 0);
  if (r.layout === "bigCoupon") {
    top.push({ k: "row", bits: logo, text: c.headline, size: h(54), gap: g0(20) });
    if (c.coupon) top.push({ k: "coupon", big: true, percent: c.coupon.percent, code: c.coupon.code, minSpend: c.coupon.minSpend, gap: s(30) });
    if (c.note) top.push({ k: "text", text: c.note, size: t(32), bold: b, gap: s(28) });
    if (c.signOff) top.push({ k: "text", text: c.signOff, size: t(30), bold: b, gap: s(14) });
    if (c.divider) top.push({ k: "text", text: dividerLine(ctx, r, c.divider, sm(28)), size: sm(28), gap: s(20) });
  } else if (r.layout === "minimal") {
    if (logo) top.push({ k: "logo", bits: logo, align: "center", gap: g0(20) });
    top.push({ k: "text", text: c.defaultHeadline === false ? c.headline : c.headline.replace("!", "."), size: h(52), bold: true, gap: top.length ? s(30) : 0 });
    if (c.note) top.push({ k: "text", text: c.note, size: t(32), bold: b, gap: s(22) });
    if (c.signOff) top.push({ k: "text", text: c.signOff, size: t(30), bold: b, gap: s(14) });
    if (c.divider) top.push({ k: "text", text: dividerLine(ctx, r, c.divider, sm(28)), size: sm(28), gap: s(20) });
    if (c.coupon) top.push({ k: "text", text: `${c.coupon.percent}% off your next order${minLabel(c.coupon.minSpend, " of ")}: ${c.coupon.code}`, size: t(34), bold: true, gap: s(34) });
  } else {
    if (logo) top.push({ k: "logo", bits: logo, align: "center", gap: g0(20) });
    top.push({ k: "text", text: c.headline, size: h(62), bold: true, gap: top.length ? s(30) : 0 });
    if (c.note) top.push({ k: "text", text: c.note, size: t(33), bold: b, gap: s(22) });
    if (c.signOff) top.push({ k: "text", text: c.signOff, size: t(31), bold: b, gap: s(14) });
    if (c.divider) top.push({ k: "text", text: dividerLine(ctx, r, c.divider, sm(28)), size: sm(28), gap: s(20) });
    if (c.coupon) top.push({ k: "coupon", big: false, percent: c.coupon.percent, code: c.coupon.code, minSpend: c.coupon.minSpend, gap: s(32) });
  }
  if (c.help) top.push({ k: "text", text: c.help, size: sm(27), bold: b, gap: s(28) });
  if (c.care) top.push({ k: "text", text: `Care tip: ${c.care}`, size: sm(27), bold: b, gap: s(18) });
  // eBay wants the coupon terms readable: never under 20 dots, at most 26.
  if (c.coupon) bottom.push({ k: "text", text: c.coupon.terms, size: Math.max(MIN_SMALL, Math.min(26, Math.round(21 * ts * f))), gap: 0 });
  return { top, bottom };
}

export function fontFor(r: RenderInput, size: number, bold?: boolean) {
  return `${bold ? "700 " : ""}${size}px ${FONTS[r.font]}`;
}

function measure(ctx: CanvasRenderingContext2D, r: RenderInput, b: Block): number {
  if (b.k === "logo") return b.bits.height;
  if (b.k === "row") {
    const textW = b.bits && b.bits.width ? INNER - b.bits.width - 24 : INNER;
    ctx.font = fontFor(r, b.size, true);
    const th = wrap(ctx, b.text, textW).length * b.size * 1.15;
    return Math.max(b.bits?.height ?? 0, th);
  }
  if (b.k === "coupon") return b.big ? 294 : 190;
  ctx.font = fontFor(r, b.size, b.bold);
  return wrap(ctx, b.text, INNER).length * b.size * 1.25;
}

function putBits(target: Uint8Array, bits: BwResult, x0: number, y0: number) {
  // Whole dots only: a fractional y (text heights are fractional) would shift
  // every row by half a card width.
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  for (let y = 0; y < bits.height; y++) {
    const ty = y0 + y;
    if (ty < 0 || ty >= CARD_H) continue;
    for (let x = 0; x < bits.width; x++) {
      const tx = x0 + x;
      if (tx >= 0 && tx < CARD_W && bits.black[y * bits.width + x]) target[ty * CARD_W + tx] = 1;
    }
  }
}

export interface RenderedCard extends BitPage {
  /** true when the text had to shrink to fit. */
  shrunk: boolean;
  /** How much the letters were shrunk to fit (1 = not at all). */
  fit: number;
  /** true when the logo was made smaller to fit. */
  logoShrunk: boolean;
  /** true when even the smallest letters and logo don't fit: the end runs off the card. */
  overflow: boolean;
}

/** Nearest-neighbour shrink of black-and-white logo dots. */
function scaleBits(bits: BwResult, k: number): BwResult {
  const w = Math.max(1, Math.round(bits.width * k)), h = Math.max(1, Math.round(bits.height * k));
  const black = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(bits.height - 1, Math.floor(y / k));
    for (let x = 0; x < w; x++) black[y * w + x] = bits.black[sy * bits.width + Math.min(bits.width - 1, Math.floor(x / k))];
  }
  return { ...bits, black, width: w, height: h };
}

/** Draws the card and returns its black dots (CARD_W x CARD_H). */
export function renderCard(r: RenderInput): RenderedCard {
  PAD = contentPad(r.background, BASE_PAD);
  INNER = CARD_W - PAD * 2;
  const bgOn = hasBackground(r.background);
  const c = canvas(CARD_W, CARD_H);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.textBaseline = "top";

  // Too full: shrink the letters first (never under the minimums), then the
  // logo (never under MIN_LOGO_FIT); past that the card says it overflows.
  let f = 1;
  let logo = r.logo;
  let layout = blocksFor(r, f, logo, ctx);
  const total = (l: typeof layout) => {
    const sum = (bs: Block[]) => bs.reduce((a, b) => a + measure(ctx, r, b) + ("gap" in b ? b.gap : 0), 0);
    return sum(l.top) + sum(l.bottom) + 36;
  };
  const room = CARD_H - PAD * 2;
  // Tighter spacing first (the letters keep the size picked), then smaller letters.
  let gf = 1;
  while (total(layout) > room && gf > 0.5) {
    gf = Math.round((gf - 0.1) * 100) / 100;
    layout = blocksFor(r, f, logo, ctx, gf);
  }
  while (total(layout) > room && f > 0.4) {
    f = Math.round((f - 0.05) * 100) / 100;
    layout = blocksFor(r, f, logo, ctx, gf);
  }
  let logoShrunk = false;
  if (total(layout) > room && r.logo && r.logo.height > MIN_LOGO_FIT) {
    const over = total(layout) - room;
    const k = Math.max(MIN_LOGO_FIT / r.logo.height, (r.logo.height - over) / r.logo.height);
    logo = scaleBits(r.logo, k);
    logoShrunk = true;
    layout = blocksFor(r, f, logo, ctx, gf);
  }
  const overflow = total(layout) > room + 1;

  const logos: Array<{ bits: BwResult; x: number; y: number }> = [];
  // Spaces the background keeps clear (words never sit on a pattern).
  const clear: Box[] = [];
  const keepClear = (x: number, y: number, w: number, h: number, pad = KNOCKOUT_PAD) => clear.push({ x: x - pad, y: y - pad, w: w + pad * 2, h: h + pad * 2 });
  const draw = (b: Block, y: number): number => {
    if ("gap" in b) y += b.gap;
    if (b.k === "logo") {
      const lx = Math.round((CARD_W - b.bits.width) / 2);
      logos.push({ bits: b.bits, x: lx, y });
      keepClear(lx, y, b.bits.width, b.bits.height);
      return y + b.bits.height;
    }
    if (b.k === "row") {
      const lw = b.bits && b.bits.width ? b.bits.width : 0;
      const h = measure(ctx, r, b);
      keepClear(PAD, y, INNER, h);
      if (b.bits && lw) logos.push({ bits: b.bits, x: PAD, y: y + Math.round((h - b.bits.height) / 2) });
      ctx.font = fontFor(r, b.size, true);
      ctx.textAlign = lw ? "left" : "center";
      const tx = lw ? PAD + lw + 24 : CARD_W / 2;
      const lines = wrap(ctx, b.text, lw ? INNER - lw - 24 : INNER);
      let ty = y + Math.round((h - lines.length * b.size * 1.15) / 2);
      for (const l of lines) { ctx.fillText(l, tx, ty); ty += b.size * 1.15; }
      return y + h;
    }
    if (b.k === "coupon") {
      const h = measure(ctx, r, b);
      keepClear(PAD, y, INNER, h, KNOCKOUT_PAD + 4);
      ctx.textAlign = "center";
      if (b.big) {
        ctx.lineWidth = 8;
        ctx.setLineDash([]);
        ctx.strokeRect(PAD + 4, y + 4, INNER - 8, h - 8);
        ctx.font = fontFor(r, 112, true);
        ctx.fillText(`${b.percent}% OFF`, CARD_W / 2, y + 30);
        ctx.font = fontFor(r, fitSize(ctx, r, b.code, 64, INNER - 80), true);
        ctx.fillText(b.code, CARD_W / 2, y + 30 + 124);
        ctx.font = fontFor(r, 30);
        ctx.font = fontFor(r, fitSize(ctx, r, `your next order${minLabel(b.minSpend, " of ")} from our eBay store`, 30, INNER - 60, 20));
        ctx.fillText(`your next order${minLabel(b.minSpend, " of ")} from our eBay store`, CARD_W / 2, y + 30 + 124 + 78);
      } else {
        ctx.lineWidth = 4;
        // A dashed box gets lost in a pattern: solid when background art is on.
        ctx.setLineDash(bgOn ? [] : [14, 10]);
        ctx.strokeRect(PAD + 2, y + 2, INNER - 4, h - 4);
        ctx.setLineDash([]);
        ctx.font = fontFor(r, 32, true);
        ctx.fillText(`${b.percent}% OFF YOUR NEXT ORDER`, CARD_W / 2, y + 24);
        ctx.font = fontFor(r, fitSize(ctx, r, b.code, 60, INNER - 80), true);
        ctx.fillText(b.code, CARD_W / 2, y + 24 + 44);
        ctx.font = fontFor(r, 26);
        ctx.font = fontFor(r, fitSize(ctx, r, `Use the code at checkout on eBay${minLabel(b.minSpend, " · orders ")}`, 26, INNER - 60, 20));
        ctx.fillText(`Use the code at checkout on eBay${minLabel(b.minSpend, " · orders ")}`, CARD_W / 2, y + 24 + 44 + 72);
      }
      return y + h;
    }
    ctx.font = fontFor(r, b.size, b.bold);
    ctx.textAlign = "center";
    let ty = y;
    let widest = 0;
    for (const l of wrap(ctx, b.text, INNER)) {
      ctx.fillText(l, CARD_W / 2, ty);
      widest = Math.max(widest, Math.min(INNER, ctx.measureText(l).width));
      ty += b.size * 1.25;
    }
    keepClear(CARD_W / 2 - widest / 2, y, widest, ty - y);
    return ty;
  };

  // Terms sit at the bottom edge; the rest is centred in the space above them.
  const bottomH = layout.bottom.reduce((a, b) => a + measure(ctx, r, b), 0);
  const topH = layout.top.reduce((a, b) => a + measure(ctx, r, b) + ("gap" in b ? b.gap : 0), 0);
  const spare = CARD_H - PAD * 2 - bottomH - (bottomH ? 36 : 0) - topH;
  let y = PAD + Math.max(0, Math.floor(spare / 2));
  for (const b of layout.top) y = draw(b, y);
  let by = CARD_H - PAD - bottomH;
  for (const b of layout.bottom) by = draw(b, by);

  const data = ctx.getImageData(0, 0, CARD_W, CARD_H).data;
  const black = new Uint8Array(CARD_W * CARD_H);
  for (let i = 0; i < black.length; i++) {
    const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    black[i] = lum < 150 ? 1 : 0;
  }
  for (const l of logos) putBits(black, l.bits, l.x, l.y);
  if (bgOn && r.background) applyBackground(black, CARD_W, CARD_H, r.background, mergeClear(clear));
  return { black, width: CARD_W, height: CARD_H, shrunk: f < 1, fit: f, logoShrunk, overflow };
}

/** Joins clear spaces that nearly touch into one calm panel (no thin slivers of pattern between lines). */
function mergeClear(boxes: Box[]): Box[] {
  const out = [...boxes].sort((p, q) => p.y - q.y).map((b) => ({ ...b }));
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++)
      for (let j = i + 1; j < out.length && !changed; j++) {
        const p = out[i], q = out[j];
        const gapY = Math.max(p.y, q.y) - Math.min(p.y + p.h, q.y + q.h);
        const gapX = Math.max(p.x, q.x) - Math.min(p.x + p.w, q.x + q.w);
        if (gapY < 48 && gapX < 48) {
          const x = Math.min(p.x, q.x), y = Math.min(p.y, q.y);
          out[i] = { x, y, w: Math.max(p.x + p.w, q.x + q.w) - x, h: Math.max(p.y + p.h, q.y + q.h) - y };
          out.splice(j, 1);
          changed = true;
        }
      }
  }
  return out;
}

function fitSize(ctx: CanvasRenderingContext2D, r: RenderInput, text: string, size: number, maxW: number, min = 28): number {
  let s = size;
  ctx.font = fontFor(r, s, true);
  while (s > min && ctx.measureText(text).width > maxW) { s -= 2; ctx.font = fontFor(r, s, true); }
  return s;
}

/** Paints black dots onto a visible canvas (preview). */
export function paintBits(target: HTMLCanvasElement, page: BitPage) {
  target.width = page.width;
  target.height = page.height;
  const ctx = target.getContext("2d")!;
  const img = ctx.createImageData(page.width, page.height);
  for (let i = 0; i < page.black.length; i++) {
    const v = page.black[i] ? 0 : 255;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function cardsPdf(pages: BitPage[], paper: PaperSize = "4x6"): Blob {
  return new Blob([buildBitPdf(pages, paper) as BlobPart], { type: "application/pdf" });
}
