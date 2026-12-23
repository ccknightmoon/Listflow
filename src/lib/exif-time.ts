// When a photo was taken, from its EXIF data (browser-safe, no deps).
//
// Used to group camera-roll uploads by the pauses between shots (see
// src/lib/time-grouping.ts). Reads JPEG and HEIC.
// Must run on the ORIGINAL file: compressing
// through a canvas drops EXIF. Reads only the first 256 KB.
//
// Returns milliseconds on a "camera clock" (DateTimeOriginal has no time
// zone, so it's read as if UTC). Only differences between photos matter.

const HEAD_BYTES = 256 * 1024;

export async function readCaptureTimeMs(file: Blob): Promise<number | null> {
  try {
    const view = new DataView(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const jpeg = parseJpegCaptureTime(view);
    if (jpeg !== null) return jpeg;
    // iPhone originals (HEIC), e.g. AirDropped to a Mac: the EXIF block is an
    // item of its own somewhere in the file, found through the index up front.
    const at = findHeicExif(view);
    if (!at) return null;
    return parseHeicExif(new DataView(await file.slice(at.offset, at.offset + Math.min(at.length, HEAD_BYTES)).arrayBuffer()));
  } catch {
    return null;
  }
}

/** DateTimeOriginal (+ SubSecTimeOriginal) from a JPEG's APP1/Exif block. */
export function parseJpegCaptureTime(view: DataView): number | null {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null; // not a JPEG
  let off = 2;
  while (off + 4 <= view.byteLength) {
    const marker = view.getUint16(off);
    if ((marker & 0xff00) !== 0xff00) return null;
    const size = view.getUint16(off + 2);
    if (marker === 0xffe1 && off + 10 <= view.byteLength && view.getUint32(off + 4) === 0x45786966 /* "Exif" */) {
      return parseTiff(view, off + 10, Math.min(view.byteLength, off + 2 + size));
    }
    if (marker === 0xffda) return null; // start of image data: no EXIF before it
    off += 2 + size;
  }
  return null;
}

const fourcc = (v: DataView, o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

/** Child boxes of an ISO media file between two offsets: [type, body start, end]. */
function boxes(v: DataView, from: number, to: number): Array<[string, number, number]> {
  const out: Array<[string, number, number]> = [];
  let o = from;
  while (o + 8 <= to) {
    let size = v.getUint32(o);
    let head = 8;
    if (size === 1) {
      if (o + 16 > to) break;
      size = v.getUint32(o + 8) * 2 ** 32 + v.getUint32(o + 12);
      head = 16;
    } else if (size === 0) size = to - o;
    if (size < head) break;
    out.push([fourcc(v, o + 4), o + head, Math.min(o + size, to)]);
    o += size;
  }
  return out;
}

/** Where a HEIC/HEIF file keeps its EXIF block (from its first bytes), or null. */
export function findHeicExif(v: DataView): { offset: number; length: number } | null {
  if (v.byteLength < 12 || fourcc(v, 4) !== "ftyp") return null;
  const meta = boxes(v, 0, v.byteLength).find(([t]) => t === "meta");
  if (!meta) return null;
  const inside = boxes(v, meta[1] + 4, meta[2]); // meta, iinf, infe and iloc start with version + flags
  const iinf = inside.find(([t]) => t === "iinf");
  const iloc = inside.find(([t]) => t === "iloc");
  if (!iinf || !iloc) return null;
  let exifId = -1;
  for (const [t, b] of boxes(v, iinf[1] + (v.getUint8(iinf[1]) === 0 ? 6 : 8), iinf[2])) {
    const ver = t === "infe" ? v.getUint8(b) : 0;
    if (ver < 2) continue;
    const id = ver === 2 ? v.getUint16(b + 4) : v.getUint32(b + 4);
    if (fourcc(v, b + (ver === 2 ? 8 : 10)) === "Exif") { exifId = id; break; }
  }
  if (exifId < 0) return null;
  let o = iloc[1];
  const ver = v.getUint8(o);
  const sizes = v.getUint16(o + 4);
  const offSize = sizes >> 12, lenSize = (sizes >> 8) & 15, baseSize = (sizes >> 4) & 15, idxSize = ver === 0 ? 0 : sizes & 15;
  o += 6;
  const num = (n: number) => {
    let x = 0;
    for (let i = 0; i < n; i++) x = x * 256 + v.getUint8(o++);
    return x;
  };
  const count = num(ver < 2 ? 2 : 4);
  for (let i = 0; i < count; i++) {
    const id = num(ver < 2 ? 2 : 4);
    const method = ver === 0 ? 0 : num(2) & 15;
    num(2); // data reference
    const base = num(baseSize);
    const extents = num(2);
    for (let e = 0; e < extents; e++) {
      num(idxSize);
      const off = num(offSize), length = num(lenSize);
      if (id === exifId) return method === 0 && length > 0 ? { offset: base + off, length } : null;
    }
  }
  return null;
}

/** The time from a HEIC EXIF block (4 bytes say where its TIFF part starts). */
export function parseHeicExif(v: DataView): number | null {
  if (v.byteLength < 12) return null;
  return parseTiff(v, 4 + v.getUint32(0), v.byteLength);
}

function parseTiff(view: DataView, tiff: number, end: number): number | null {
  if (tiff + 8 > end) return null;
  const order = view.getUint16(tiff);
  const le = order === 0x4949;
  if (!le && order !== 0x4d4d) return null;
  const u16 = (o: number) => view.getUint16(o, le);
  const u32 = (o: number) => view.getUint32(o, le);
  const ascii = (o: number, n: number) => {
    let s = "";
    for (let i = 0; i < n && o + i < end; i++) {
      const c = view.getUint8(o + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  const readIfd = (ifd: number): Map<number, { type: number; count: number; valueOff: number }> => {
    const tags = new Map<number, { type: number; count: number; valueOff: number }>();
    if (ifd + 2 > end) return tags;
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > end) break;
      const type = u16(e + 2);
      const count = u32(e + 4);
      // ASCII values longer than 4 bytes live at an offset from the TIFF header.
      const valueOff = type === 2 && count > 4 ? tiff + u32(e + 8) : e + 8;
      tags.set(u16(e), { type, count, valueOff });
    }
    return tags;
  };
  const ifd0 = readIfd(tiff + u32(tiff + 4));
  const exifPtr = ifd0.get(0x8769);
  const exif = exifPtr ? readIfd(tiff + u32(exifPtr.valueOff)) : new Map();
  const dt = exif.get(0x9003) ?? exif.get(0x9004) ?? ifd0.get(0x0132); // DateTimeOriginal, DateTimeDigitized, DateTime
  if (!dt || dt.type !== 2) return null;
  const ms = parseExifDate(ascii(dt.valueOff, dt.count));
  if (ms == null) return null;
  const sub = exif.get(0x9291) ?? exif.get(0x9292);
  const subStr = sub && sub.type === 2 ? ascii(sub.valueOff, sub.count).trim() : "";
  const frac = /^\d+$/.test(subStr) ? Number(`0.${subStr}`) * 1000 : 0;
  return ms + Math.round(frac);
}

/** "2026:11:24 14:03:22" -> ms (read as UTC). */
export function parseExifDate(s: string): number | null {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number);
  if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d, h, mi, se);
}
