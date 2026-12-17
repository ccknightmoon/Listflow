// Tiny PDF writer: one black-and-white picture per page, filling the page.
// Used for 4x6 thank-you cards (thermal printers print 1-bit anyway, so the
// PDF holds exactly the dots the preview shows). No library needed. Pure.

export interface BitPage {
  /** 1 = black dot, row by row. */
  black: Uint8Array;
  width: number;
  height: number;
}

const enc = new TextEncoder();

/** Packs dots into PDF DeviceGray 1-bit rows (bit 0 = black, rows padded to a byte). */
export function packRows(p: BitPage): Uint8Array {
  const rowBytes = Math.ceil(p.width / 8);
  const out = new Uint8Array(rowBytes * p.height).fill(0xff);
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      if (p.black[y * p.width + x]) out[y * rowBytes + (x >> 3)] &= ~(0x80 >> (x & 7));
    }
  }
  return out;
}

export type PaperSize = "4x6" | "letter";

/** Where each picture goes on each sheet (points; PDF origin is bottom-left). */
export interface Sheet { w: number; h: number; items: Array<{ page: BitPage; x: number; y: number; w: number; h: number }>; cutLines: boolean }

/** 4x6: one card per label. Letter: two real-size 4x6 cards side by side, with cut lines. */
export function layoutSheets(cards: BitPage[], paper: PaperSize): Sheet[] {
  if (paper === "letter") {
    const sheets: Sheet[] = [];
    for (let i = 0; i < cards.length; i += 2) {
      const items = cards.slice(i, i + 2).map((page, j) => ({ page, x: 18 + j * 288, y: 180, w: 288, h: 432 }));
      sheets.push({ w: 612, h: 792, items, cutLines: true });
    }
    return sheets;
  }
  return cards.map((page) => ({ w: 288, h: 432, items: [{ page, x: 0, y: 0, w: 288, h: 432 }], cutLines: false }));
}

/** Builds the PDF: one sheet per page, pictures placed as layoutSheets says. */
export function buildBitPdf(cards: BitPage[], paper: PaperSize = "4x6"): Uint8Array {
  const sheets = layoutSheets(cards, paper);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const offsets: number[] = [];
  const push = (c: Uint8Array | string) => { const b = typeof c === "string" ? enc.encode(c) : c; chunks.push(b); size += b.length; };
  const obj = (n: number, body: () => void) => { offsets[n] = size; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };

  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  // 1 catalog, 2 pages; then per sheet: page, content; then its images.
  let next = 3;
  const plan = sheets.map((sh) => { const page = next; const content = next + 1; next += 2; const imgs = sh.items.map(() => next++); return { sh, page, content, imgs }; });
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push(`<< /Type /Pages /Count ${plan.length} /Kids [${plan.map((p) => `${p.page} 0 R`).join(" ")}] >>`));
  for (const { sh, page, content, imgs } of plan) {
    const xo = imgs.map((n, i) => `/Im${i} ${n} 0 R`).join(" ");
    obj(page, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sh.w} ${sh.h}] /Resources << /XObject << ${xo} >> >> /Contents ${content} 0 R >>`));
    let body = sh.items.map((it, i) => `q ${it.w} 0 0 ${it.h} ${it.x} ${it.y} cm /Im${i} Do Q`).join("\n");
    if (sh.cutLines) body += "\n0.5 w [4 3] 0 d " + sh.items.map((it) => `${it.x} ${it.y} ${it.w} ${it.h} re S`).join(" ");
    obj(content, () => push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`));
    sh.items.forEach((it, i) => {
      const data = packRows(it.page);
      obj(imgs[i], () => {
        push(`<< /Type /XObject /Subtype /Image /Width ${it.page.width} /Height ${it.page.height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Interpolate false /Length ${data.length} >>\nstream\n`);
        push(data);
        push("\nendstream");
      });
    });
  }
  const total = next;
  const xref = size;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
