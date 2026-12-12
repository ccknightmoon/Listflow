// SKU cards as one run (advisor plan, Sel chose "Build all of it", Dec 12).
//
// Sel numbers SKU cards in order (1751, 1752, ...). A misread card used to
// pass: the old fixer only changed a card whose two neighbours were n and
// n+2, so two misreads side by side, duplicates and the last card were never
// fixed. This treats the whole batch as one run: find the start number most
// cards agree with, keep a genuinely skipped card (two or more cards in a row
// that agree on the jump), and renumber cards that look misread (a repeat,
// wrong length, one or two wrong digits, unreadable). A card a sharp re-read
// says it's sure of is never renumbered, only flagged. Pure, tested.

export interface RunFix { group: number; from: string; to: string }
export interface RunResult {
  codes: Array<string | undefined>;
  fixed: RunFix[];
  /** Cards that don't fit and weren't changed: worth a look. */
  doubtful: number[];
  /** Numbers the run jumps over (a card that wasn't shot). */
  skipped: string[];
  /** Where each card should be by the run (null = no run found). */
  expected: Array<string | null>;
}

const num = (c: string | undefined) => (c && /^\d{1,9}$/.test(c.trim()) ? Number(c.trim()) : null);

function digitsOff(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

/** Start number most cards agree with (card k = start + k, allowing real skips). Null when no clear run. */
export function bestRunStart(codes: Array<string | undefined>, opts: { sure?: Array<boolean | undefined> } = {}): { start: number; matches: number; width: number } | null {
  const starts = new Set<number>();
  codes.forEach((c, k) => { const v = num(c); if (v !== null) starts.add(v - k); });
  const ranked = [...starts].map((st) => ({ start: st, matches: walk(codes, st, 0, opts.sure).matches })).sort((a, b) => b.matches - a.matches || a.start - b.start);
  if (!ranked.length) return null;
  const { start, matches } = ranked[0];
  const second = ranked[1]?.matches ?? 0;
  const n = codes.length;
  if (matches < Math.min(3, n) || matches < Math.ceil(0.4 * n) || matches <= second) return null;
  const width = Math.max(...codes.filter((c) => num(c) !== null).map((c) => c!.trim().length));
  return { start, matches, width };
}

/** Expected number per card from a start, with real skips (2+ cards agree on a jump of 1-3). */
function walk(codes: Array<string | undefined>, start: number, width: number, sure?: Array<boolean | undefined>) {
  const n = codes.length;
  const expected: number[] = [];
  const skipped: number[] = [];
  let off = 0;
  let matches = 0;
  for (let k = 0; k < n; k++) {
    let want = start + off + k;
    const v = num(codes[k]);
    if (k > 0 && v !== null && v > want && v - want <= 3) {
      const d = v - want;
      let agree = 0;
      for (let j = k; j < n && num(codes[j]) === start + off + d + j; j++) agree++;
      if (agree >= 2 || (agree === 1 && sure?.[k])) {
        for (let x = want; x < v; x++) skipped.push(x);
        off += d;
        want = v;
      }
    }
    expected.push(want);
    if (v === want) matches++;
  }
  void width;
  return { expected, skipped, matches };
}

export function solveSkuRun(
  codes: Array<string | undefined>,
  opts: { sure?: Array<boolean | undefined>; used?: Set<string> } = {},
): RunResult {
  const n = codes.length;
  const out = codes.map((c) => c?.trim() || undefined);
  const none: RunResult = { codes: out, fixed: [], doubtful: [], skipped: [], expected: out.map(() => null) };
  if (n < 3) return none;
  const run = bestRunStart(out, opts);
  if (!run) return none;
  const pad = (v: number) => String(v).padStart(run.width, "0");
  const plan = walk(out, run.start, run.width, opts.sure);
  const seen = new Map<string, number>();
  for (const c of out) if (c) seen.set(c, (seen.get(c) ?? 0) + 1);

  const fixed: RunFix[] = [];
  const expected = plan.expected.map(pad);
  // Repeat: a fix can free the number another card needs (1753, 1753, 1754).
  const pending = new Set<number>(expected.map((w, k) => (out[k] === w ? -1 : k)).filter((k) => k >= 0));
  for (let changed = true; changed; ) {
    changed = false;
    for (const k of [...pending]) {
      const w = expected[k];
      const c = out[k];
      const v = num(c);
      const repeat = !!c && (seen.get(c) ?? 0) > 1;
      const misread = !c || v === null || c.length !== w.length || digitsOff(c, w) <= 2 || repeat;
      const taken = out.some((x, j) => j !== k && x === w) || !!opts.used?.has(w);
      if (!misread || opts.sure?.[k] || taken) continue;
      fixed.push({ group: k, from: c ?? "", to: w });
      if (c) seen.set(c, (seen.get(c) ?? 1) - 1);
      out[k] = w;
      seen.set(w, 1);
      pending.delete(k);
      changed = true;
    }
  }
  fixed.sort((a, b) => a.group - b.group);
  const doubtful = [...pending].sort((a, b) => a - b);
  return { codes: out, fixed, doubtful, skipped: plan.skipped.map(pad), expected };
}

/** After one SKU is typed: the following cards as a run from it (for "Shift the next N"). */
export function shiftFrom(codes: Array<string | undefined>, at: number, typed: string): Array<{ group: number; to: string }> {
  const v = num(typed);
  if (v === null) return [];
  const width = typed.trim().length;
  const out: Array<{ group: number; to: string }> = [];
  for (let k = at + 1; k < codes.length; k++) {
    const to = String(v + (k - at)).padStart(width, "0");
    if (codes[k] !== to) out.push({ group: k, to });
  }
  return out;
}

/** Pure-ish: the sharp re-read's answer, cleaned. Used by /api/detect-item-dividers (read mode). */
export function parseCardReads(raw: string, count: number): Array<{ index: number; code: string; sure: boolean }> {
  try {
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()) as { cards?: Array<{ index?: unknown; code?: unknown; sure?: unknown }> };
    return (parsed.cards ?? [])
      .filter((c) => Number.isInteger(c.index) && (c.index as number) >= 0 && (c.index as number) < count && typeof c.code === "string" && c.code.trim())
      .map((c) => ({ index: c.index as number, code: String(c.code).trim().replace(/[Oo]/g, "0"), sure: c.sure === true }));
  } catch {
    return [];
  }
}

