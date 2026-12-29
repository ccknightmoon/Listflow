// Choosing photos: newest first on screen, sent in the order they were taken.
export interface Shot { id: string; takenAt: number; uri: string; width: number; height: number }

/** Press and hold: every photo between the last one tapped and this one. */
export function pickRange(list: Shot[], chosen: ReadonlySet<string>, from: string | null, to: string, max: number): Set<string> {
  const out = new Set(chosen);
  const a = from === null ? -1 : list.findIndex((s) => s.id === from), b = list.findIndex((s) => s.id === to);
  if (b < 0) return out;
  const [lo, hi] = a < 0 ? [b, b] : [Math.min(a, b), Math.max(a, b)];
  for (let i = lo; i <= hi && out.size < max; i++) out.add(list[i].id);
  return out;
}

export function toggle(chosen: ReadonlySet<string>, id: string, max: number): Set<string> {
  const out = new Set(chosen);
  if (!out.delete(id) && out.size < max) out.add(id);
  return out;
}

export function takenToday(list: Shot[], now: Date): string[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return list.filter((s) => s.takenAt >= start).map((s) => s.id);
}

/** Oldest first; two shots in the same instant keep the phone's own order. */
export function shotOrder(list: Shot[], chosen: ReadonlySet<string>): Shot[] {
  return list.map((s, i) => ({ s, i })).filter(({ s }) => chosen.has(s.id)).sort((x, y) => x.s.takenAt - y.s.takenAt || y.i - x.i).map(({ s }) => s);
}
