// Test photos that say what they are in a real browser. Batch upload decodes,
// shrinks and re-saves every photo, so a file's bytes don't survive; a 4x4
// grid of big black/white squares does. 16 squares: card? · item (8 bits) ·
// photo number (4) · check (3).
import type { Page } from "playwright";

export interface Shot { card: boolean; item: number; k: number }

const check = (v: number) => (v ^ (v >> 3) ^ (v >> 6) ^ (v >> 9) ^ (v >> 12)) & 7;
export function encode(s: Shot): number {
  const v = (s.card ? 1 << 12 : 0) | (s.item << 4) | s.k;
  return (v << 3) | check(v);
}
export function decode(bits: number): Shot {
  const v = bits >> 3;
  if (check(v) !== (bits & 7)) throw new Error(`unreadable test photo (${bits.toString(2)})`);
  return { card: !!(v >> 12), item: (v >> 4) & 255, k: v & 15 };
}

/** Real JPEGs, drawn by the browser, phone-sized. */
export async function makePhoto(page: Page, s: Shot, w = 1800, h = 2400): Promise<Buffer> {
  const b64 = await page.evaluate(([bits, w, h]) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    // A busy edge: the app trims plain borders, which would shift the squares.
    for (let y = 0; y < h; y += 40) for (let x = 0; x < w; x += 40) { g.fillStyle = `hsl(${(x * 7 + y * 13) % 360} 70% ${30 + ((x * 3 + y * 5) % 40)}%)`; g.fillRect(x, y, 40, 40); }
    const m = 0.1;
    for (let i = 0; i < 16; i++) {
      g.fillStyle = (bits >> i) & 1 ? "#f0f0f0" : "#101010";
      g.fillRect(w * (m + ((i % 4) * (1 - 2 * m)) / 4), h * (m + (Math.floor(i / 4) * (1 - 2 * m)) / 4), (w * (1 - 2 * m)) / 4, (h * (1 - 2 * m)) / 4);
    }
    return c.toDataURL("image/jpeg", 0.8).split(",")[1];
  }, [encode(s), w, h] as const);
  return Buffer.from(b64, "base64");
}

/** What a photo the app sent (any size, any quality) shows. */
export async function readPhoto(page: Page, jpeg: Buffer): Promise<Shot> {
  const bits = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/jpeg;base64,${b64}`; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(img, 0, 0);
    let bits = 0;
    for (let i = 0; i < 16; i++) {
      const p = g.getImageData(Math.floor(img.width * (0.1 + ((i % 4) + 0.5) * 0.2)), Math.floor(img.height * (0.1 + (Math.floor(i / 4) + 0.5) * 0.2)), 1, 1).data;
      if (p[0] + p[1] + p[2] > 384) bits |= 1 << i;
    }
    return bits;
  }, jpeg.toString("base64"));
  return decode(bits);
}

/** Adds the time the photo was taken, the way a phone writes it (EXIF, with milliseconds). */
export function withTime(jpeg: Buffer, takenAt: number): Buffer {
  const iso = new Date(takenAt).toISOString(); // 2026-12-04T15:00:03.123Z
  const date = `${iso.slice(0, 10).replace(/-/g, ":")} ${iso.slice(11, 19)}\0`;
  const t = Buffer.alloc(76);
  t.write("MM", 0); t.writeUInt16BE(42, 2); t.writeUInt32BE(8, 4);
  const entry = (at: number, tag: number, type: number, count: number) => { t.writeUInt16BE(tag, at); t.writeUInt16BE(type, at + 2); t.writeUInt32BE(count, at + 4); };
  t.writeUInt16BE(1, 8); entry(10, 0x8769, 4, 1); t.writeUInt32BE(26, 18); // -> the Exif block at 26
  t.writeUInt16BE(2, 26);
  entry(28, 0x9003, 2, 20); t.writeUInt32BE(56, 36); // DateTimeOriginal
  entry(40, 0x9291, 2, 4); t.write(`${iso.slice(20, 23)}\0`, 48); // SubSecTimeOriginal
  t.write(date, 56, "latin1");
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 2 + 6 + t.length]), Buffer.from("Exif\0\0", "latin1"), t]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}
