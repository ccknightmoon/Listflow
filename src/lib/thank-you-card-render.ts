// Draws a thank-you card at the thermal printer's own dot size (4x6 in at
// 203 dpi = 812 x 1218) and turns it into pure black and white, so the
// preview on screen is exactly what prints. Browser only (canvas).

import { toBlackWhite, trimWhite, type BwResult } from "@/lib/logo-bw";
import { buildBitPdf, type BitPage, type PaperSize } from "@/lib/pdf-1bit";
import type { CardContent, CardFont, CardLayout, LogoSettings, LogoSize } from "@/lib/thank-you-card";

/** " of $25+" style minimum-spend words for the coupon box ("" when there is no minimum). */
function minLabel(minSpend: number, lead: string): string {
  return minSpend > 0 ? `${lead}$${Number.isInteger(minSpend) ? minSpend : minSpend.toFixed(2)}+` : "";
}

export const CARD_W = 812;
export const CARD_H = 1218;
const PAD = 40;
const INNER = CARD_W - PAD * 2;

const FONTS: Record<CardFont, string> = {
  clean: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  classic: 'Georgia, "Times New Roman", serif',
  typewriter: '"American Typewriter", "Courier New", Courier, monospace',
};

const LOGO_BOX: Record<LogoSize, number> = { s: 150, m: 230, l: 320 };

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

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width <= maxW || !line) line = t;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
  }
  return lines;
}

type Block =
  | { k: "logo"; bits: BwResult; align: "center" | "left" }
  | { k: "text"; text: string; size: number; bold?: boolean; gap: number; align?: "center" | "left"; label?: string }
  | { k: "coupon"; big: boolean; percent: number; code: string; minSpend: number; gap: number }
  | { k: "row"; bits: BwResult | null; text: string; size: number; gap: number };

export interface RenderInput {
  layout: CardLayout;
  font: CardFont;
  content: CardContent;
  /** Logo already in black and white (see logoBits) or null. */
  logo: BwResult | null;
}

/** Logo box for a layout (callers make logoBits with this). */
export function logoBox(layout: CardLayout, size: LogoSize): { w: number; h: number } {
  const h = LOGO_BOX[size];
  if (layout === "bigCoupon") return { w: Math.round(INNER * 0.45), h: Math.round(h * 0.8) };
  if (layout === "minimal") return { w: INNER, h: Math.round(h * 0.75) };
  return { w: INNER, h };
}

function blocksFor(r: RenderInput, f: number): { top: Block[]; bottom: Block[] } {
  const c = r.content;
  const top: Block[] = [];
  const bottom: Block[] = [];
  const s = (n: number) => Math.round(n * f);
  if (r.layout === "bigCoupon") {
    top.push({ k: "row", bits: r.logo, text: c.headline, size: s(54), gap: 0 });
    if (c.coupon) top.push({ k: "coupon", big: true, percent: c.coupon.percent, code: c.coupon.code, minSpend: c.coupon.minSpend, gap: s(30) });
    if (c.note) top.push({ k: "text", text: c.note, size: s(32), gap: s(28) });
  } else if (r.layout === "minimal") {
    if (r.logo) top.push({ k: "logo", bits: r.logo, align: "center" });
    top.push({ k: "text", text: c.headline.replace("!", "."), size: s(52), bold: true, gap: r.logo ? s(30) : 0 });
    if (c.note) top.push({ k: "text", text: c.note, size: s(32), gap: s(22) });
    if (c.coupon) top.push({ k: "text", text: `${c.coupon.percent}% off your next order${minLabel(c.coupon.minSpend, " of ")}: ${c.coupon.code}`, size: s(34), bold: true, gap: s(34) });
  } else {
    if (r.logo) top.push({ k: "logo", bits: r.logo, align: "center" });
    top.push({ k: "text", text: c.headline, size: s(62), bold: true, gap: r.logo ? s(30) : 0 });
    if (c.note) top.push({ k: "text", text: c.note, size: s(33), gap: s(22) });
    if (c.coupon) top.push({ k: "coupon", big: false, percent: c.coupon.percent, code: c.coupon.code, minSpend: c.coupon.minSpend, gap: s(32) });
  }
  if (c.help) top.push({ k: "text", text: c.help, size: s(27), gap: s(28) });
  if (c.care) top.push({ k: "text", text: `Care tip: ${c.care}`, size: s(27), gap: s(18) });
  if (c.coupon) bottom.push({ k: "text", text: c.coupon.terms, size: Math.max(20, s(21)), gap: 0 });
  return { top, bottom };
}

function fontFor(r: RenderInput, size: number, bold?: boolean) {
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
}

/** Draws the card and returns its black dots (CARD_W x CARD_H). */
export function renderCard(r: RenderInput): RenderedCard {
  const c = canvas(CARD_W, CARD_H);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.textBaseline = "top";

  // Shrink the text (never the terms below 20px) until it fits.
  let f = 1;
  let layout = blocksFor(r, f);
  const total = (l: typeof layout) => {
    const sum = (bs: Block[]) => bs.reduce((a, b) => a + measure(ctx, r, b) + ("gap" in b ? b.gap : 0), 0);
    return sum(l.top) + sum(l.bottom) + 36;
  };
  while (total(layout) > CARD_H - PAD * 2 && f > 0.55) {
    f -= 0.05;
    layout = blocksFor(r, f);
  }

  const logos: Array<{ bits: BwResult; x: number; y: number }> = [];
  const draw = (b: Block, y: number): number => {
    if ("gap" in b) y += b.gap;
    if (b.k === "logo") {
      logos.push({ bits: b.bits, x: Math.round((CARD_W - b.bits.width) / 2), y });
      return y + b.bits.height;
    }
    if (b.k === "row") {
      const lw = b.bits && b.bits.width ? b.bits.width : 0;
      const h = measure(ctx, r, b);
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
        ctx.font = fontFor(r, fitSize(ctx, r, `your next order${minLabel(b.minSpend, " of ")} from our eBay store`, 30, INNER - 60));
        ctx.fillText(`your next order${minLabel(b.minSpend, " of ")} from our eBay store`, CARD_W / 2, y + 30 + 124 + 78);
      } else {
        ctx.lineWidth = 4;
        ctx.setLineDash([14, 10]);
        ctx.strokeRect(PAD + 2, y + 2, INNER - 4, h - 4);
        ctx.setLineDash([]);
        ctx.font = fontFor(r, 32, true);
        ctx.fillText(`${b.percent}% OFF YOUR NEXT ORDER`, CARD_W / 2, y + 24);
        ctx.font = fontFor(r, fitSize(ctx, r, b.code, 60, INNER - 80), true);
        ctx.fillText(b.code, CARD_W / 2, y + 24 + 44);
        ctx.font = fontFor(r, 26);
        ctx.font = fontFor(r, fitSize(ctx, r, `Use the code at checkout on eBay${minLabel(b.minSpend, " · orders ")}`, 26, INNER - 60));
        ctx.fillText(`Use the code at checkout on eBay${minLabel(b.minSpend, " · orders ")}`, CARD_W / 2, y + 24 + 44 + 72);
      }
      return y + h;
    }
    ctx.font = fontFor(r, b.size, b.bold);
    ctx.textAlign = "center";
    let ty = y;
    for (const l of wrap(ctx, b.text, INNER)) { ctx.fillText(l, CARD_W / 2, ty); ty += b.size * 1.25; }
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
  return { black, width: CARD_W, height: CARD_H, shrunk: f < 1 };
}

function fitSize(ctx: CanvasRenderingContext2D, r: RenderInput, text: string, size: number, maxW: number): number {
  let s = size;
  ctx.font = fontFor(r, s, true);
  while (s > 28 && ctx.measureText(text).width > maxW) { s -= 2; ctx.font = fontFor(r, s, true); }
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
