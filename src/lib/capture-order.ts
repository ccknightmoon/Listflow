// Puts camera-roll picks in the order they were TAKEN.
//
// The iPhone photo picker hands files back in its own order (seen Dec 11,
// 2026: every 3 photos came back reversed), not shot order. SKU-card and
// time grouping both cut the photo list by position, so a shuffled list
// made items swap their first/last photos with their neighbours.
//
// Uses the camera time when every file has one, else the file time when
// none have a camera time; mixed -> keep the picker's order (the two clocks
// can differ by a time-zone offset). Stable: equal times keep pick order.

export function captureOrder(times: Array<number | null | undefined>, fileTimes: Array<number | null | undefined>): number[] {
  const idx = times.map((_, i) => i);
  const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
  let keys: number[] | null = null;
  if (times.length > 1 && times.every(ok)) keys = times as number[];
  else if (fileTimes.length > 1 && times.every((t) => !ok(t)) && fileTimes.every(ok)) keys = fileTimes as number[];
  if (!keys) return idx;
  const k = keys;
  return idx.sort((a, b) => k[a] - k[b] || a - b);
}
