// Manual crop screen (Sel, Dec 17, step 3): the frame's rules, in photo
// pixels, kept pure so they're tested without a browser.
import type { CoverBox, CropRect } from "./photo-enhance";
import { coverCropRect } from "./photo-enhance";

export type CropShape = "fit" | "square" | "free";
export type CropHandle = "move" | "nw" | "ne" | "sw" | "se";

/** Smallest frame side, as a share of the photo's short side. */
export const MIN_FRAME = 0.2;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The biggest centred square that fits. */
export function centeredSquare(w: number, h: number): CropRect {
  const s = Math.min(w, h);
  return { x: Math.round((w - s) / 2), y: Math.round((h - s) / 2), w: s, h: s };
}

/**
 * Where the frame starts for a shape. "fit" uses the AI's box on the item
 * (same rule as the auto-crop, but without its "worth it" limits), else a
 * square; "square" = biggest centred square; "free" = the whole photo.
 */
export function startFrame(shape: CropShape, w: number, h: number, box?: CoverBox | null): CropRect {
  if (shape === "free") return { x: 0, y: 0, w, h };
  if (shape === "fit" && box) {
    const r = coverCropRect(box, w, h);
    if (r) return r;
    // The auto rule said "not worth it" (or too small): still show the box with room.
    const room = 0.05 * Math.max((box.right - box.left) * w, (box.bottom - box.top) * h);
    const x = clamp(Math.round(box.left * w - room), 0, w);
    const y = clamp(Math.round(box.top * h - room), 0, h);
    return { x, y, w: clamp(Math.round(box.right * w + room), x + 1, w) - x, h: clamp(Math.round(box.bottom * h + room), y + 1, h) - y };
  }
  return centeredSquare(w, h);
}

/**
 * Drags the frame: "move" slides it (kept inside the photo); a corner resizes
 * from the opposite corner. `square` keeps it square. dx/dy are photo pixels.
 */
export function dragFrame(start: CropRect, handle: CropHandle, dx: number, dy: number, w: number, h: number, square: boolean): CropRect {
  if (handle === "move") {
    return { x: Math.round(clamp(start.x + dx, 0, w - start.w)), y: Math.round(clamp(start.y + dy, 0, h - start.h)), w: start.w, h: start.h };
  }
  const min = Math.max(1, Math.round(Math.min(w, h) * MIN_FRAME));
  const left = handle === "nw" || handle === "sw";
  const top = handle === "nw" || handle === "ne";
  // The fixed corner.
  const fx = left ? start.x + start.w : start.x;
  const fy = top ? start.y + start.h : start.y;
  // Where the dragged corner would go.
  let mx = (left ? start.x : start.x + start.w) + dx;
  let my = (top ? start.y : start.y + start.h) + dy;
  mx = left ? clamp(mx, 0, fx - min) : clamp(mx, fx + min, w);
  my = top ? clamp(my, 0, fy - min) : clamp(my, fy + min, h);
  let nw = Math.abs(fx - mx);
  let nh = Math.abs(fy - my);
  if (square) {
    const room = Math.min(left ? fx : w - fx, top ? fy : h - fy);
    const s = clamp(Math.max(nw, nh), min, room);
    nw = s;
    nh = s;
  }
  const x = left ? fx - nw : fx;
  const y = top ? fy - nh : fy;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(nw), h: Math.round(nh) };
}

/** Photo size after turning it a quarter turn (or not). */
export function turnedSize(w: number, h: number, quarterTurns: number): { w: number; h: number } {
  return quarterTurns % 2 ? { w: h, h: w } : { w, h };
}

/** Is the frame the whole photo (nothing to cut)? */
export function isWholePhoto(r: CropRect, w: number, h: number): boolean {
  return r.x <= 0 && r.y <= 0 && r.w >= w && r.h >= h;
}
