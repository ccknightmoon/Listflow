// Screenshots picked by mistake (Dec 14: Sel's 149-photo jacket batch had
// screenshots of the app, a billing page and a chat mixed in). An iPhone
// screenshot is a PNG exactly the size of the screen in pixels. Product
// photos are camera JPEG/HEIC; PNGs from other apps (e.g. a background
// remover) are a different size, so they're kept.

/** Width/height from a PNG header (first 24 bytes), or null if not a PNG. */
export function pngSize(head: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (head.length < 24 || sig.some((b, i) => head[i] !== b)) return null;
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}

/** True when a picture is the phone screen's exact size (either way round). */
export function matchesScreen(size: { width: number; height: number }, screen: { width: number; height: number; dpr: number }): boolean {
  const w = Math.round(screen.width * screen.dpr);
  const h = Math.round(screen.height * screen.dpr);
  if (w <= 0 || h <= 0) return false;
  return (size.width === w && size.height === h) || (size.width === h && size.height === w);
}

/** Reads just the file's header: no decode, no upload. */
export async function isScreenshotFile(file: Blob, screen: { width: number; height: number; dpr: number }): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 24).arrayBuffer());
    const size = pngSize(head);
    return !!size && matchesScreen(size, screen);
  } catch {
    return false;
  }
}
