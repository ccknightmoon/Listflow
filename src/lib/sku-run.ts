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

// Dec 12 rewrite (advisor-checked): the cards that already form a clean
// run are trusted (longest chain that keeps going up, allowing real skips
// of up to 3 numbers between neighbours); only cards outside that chain are
// looked at. A card in a slot with exactly one possible number is fixed
// when it reads close to it (or is unreadable / a repeat); where a skip
// makes several numbers possible, it's fixed only when exactly one of them
// is one digit away. Anything else is flagged, never changed. The old
// solver shifted a whole run when a misread sat right after a real skip
// (1753, 1755, 1956 -> 1754, 1755...). Works for runs going down too.
const MAX_SKIP = 3;

function longestChain(vals: Array<number | null>): number[] {
  const n = vals.length;
  const len = new Array(n).fill(0);
  const extra = new Array(n).fill(0);
  const prev = new Array(n).fill(-1);
  for (let j = 0; j < n; j++) {
    const vj = vals[j];
    if (vj === null) continue;
    len[j] = 1;
    for (let i = 0; i < j; i++) {
      const vi = vals[i];
      if (vi === null || !len[i]) continue;
      const gap = vj - vi - (j - i);
      if (gap < 0 || gap > MAX_SKIP) continue;
      const l = len[i] + 1, e = extra[i] + gap;
      if (l > len[j] || (l === len[j] && e < extra[j])) { len[j] = l; extra[j] = e; prev[j] = i; }
    }
  }
  let best = -1;
  for (let j = 0; j < n; j++) if (len[j] && (best < 0 || len[j] > len[best] || (len[j] === len[best] && extra[j] < extra[best]))) best = j;
  const out: number[] = [];
  for (let k = best; k >= 0; k = prev[k]) out.unshift(k);
  return out;
}

function solveUp(codes: Array<string | undefined>, opts: { sure?: Array<boolean | undefined>; used?: Set<string> }): RunResult & { chain: number } {
  const n = codes.length;
  const out = codes.map((c) => c?.trim() || undefined);
  const vals = out.map((c) => num(c));
  const chain = longestChain(vals);
  const none = { codes: out, fixed: [], doubtful: [], skipped: [], expected: out.map(() => null), chain: chain.length };
  if (chain.length < Math.max(2, Math.ceil(0.4 * n))) return none;
  const width = Math.max(...chain.map((k) => out[k]!.length));
  const pad = (v: number) => String(v).padStart(width, "0");
  const inChain = new Set(chain);
  const expected: Array<string | null> = out.map((c, k) => (inChain.has(k) ? c! : null));
  const skipped: string[] = [];
  for (let t = 1; t < chain.length; t++) {
    const a = chain[t - 1], b = chain[t];
    if (b - a === 1) for (let x = vals[a]! + 1; x < vals[b]!; x++) skipped.push(pad(x));
  }
  const counts = new Map<string, number>();
  for (const c of out) if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  const taken = new Set(chain.map((k) => out[k]!));
  const fixed: RunFix[] = [];
  const doubtful: number[] = [];
  for (let k = 0; k < n; k++) {
    if (inChain.has(k)) continue;
    let lo = -1, hi = -1;
    for (const c of chain) { if (c < k) lo = c; else if (hi < 0) hi = c; }
    // Numbers that fit this slot.
    const min = lo >= 0 ? vals[lo]! + (k - lo) : vals[hi]! - (hi - k) - MAX_SKIP;
    const max = hi >= 0 ? vals[hi]! - (hi - k) : vals[lo]! + (k - lo) + MAX_SKIP;
    const cands: string[] = [];
    for (let v = Math.max(0, min); v <= max && cands.length < 8; v++) cands.push(pad(v));
    const c = out[k];
    const unreadable = !c || num(c) === null || c.length !== width;
    const repeat = !!c && (counts.get(c) ?? 0) > 1;
    let pick: string | undefined;
    if (cands.length === 1) {
      expected[k] = cands[0];
      if (unreadable || repeat || digitsOff(c!, cands[0]) <= 2) pick = cands[0];
    } else if (cands.length > 1) {
      const near = cands.filter((w) => c && digitsOff(c, w) === 1);
      if (near.length === 1) pick = near[0];
      else if ((unreadable || repeat) && lo >= 0 && hi < 0) pick = cands[0]; // last cards: the next number
      else if ((unreadable || repeat) && hi >= 0 && lo < 0) pick = cands[cands.length - 1]; // first cards: the one before
      if (pick) expected[k] = pick;
    }
    if (!pick || pick === c || opts.sure?.[k] || taken.has(pick) || opts.used?.has(pick)) {
      if (pick !== c) doubtful.push(k);
      continue;
    }
    fixed.push({ group: k, from: c ?? "", to: pick });
    out[k] = pick;
    taken.add(pick);
  }
  // Last check: still one clean run (going up, no repeats among numbers), else undo the fixes.
  const after = out.map((c) => num(c)).filter((v): v is number => v !== null);
  const clean = after.every((v, i) => i === 0 || v > after[i - 1]);
  if (!clean && fixed.length) {
    for (const f of fixed) out[f.group] = codes[f.group]?.trim() || undefined;
    return { codes: out, fixed: [], doubtful: [...new Set([...doubtful, ...fixed.map((f) => f.group)])].sort((a, b) => a - b), skipped, expected, chain: chain.length };
  }
  return { codes: out, fixed, doubtful: doubtful.sort((a, b) => a - b), skipped, expected, chain: chain.length };
}

export function solveSkuRun(
  codes: Array<string | undefined>,
  opts: { sure?: Array<boolean | undefined>; used?: Set<string> } = {},
): RunResult {
  const n = codes.length;
  const none: RunResult = { codes: codes.map((c) => c?.trim() || undefined), fixed: [], doubtful: [], skipped: [], expected: codes.map(() => null) };
  if (n < 3) return none;
  const up = solveUp(codes, opts);
  // A run counting down: solve it backwards and turn the answer around.
  const rev = <T,>(a: T[]) => [...a].reverse();
  const downRaw = solveUp(rev(codes), { sure: opts.sure ? rev(opts.sure) : undefined, used: opts.used });
  if (downRaw.chain > up.chain) {
    const m = (k: number) => n - 1 - k;
    return {
      codes: rev(downRaw.codes),
      fixed: downRaw.fixed.map((f) => ({ ...f, group: m(f.group) })).sort((a, b) => a.group - b.group),
      doubtful: downRaw.doubtful.map(m).sort((a, b) => a - b),
      skipped: rev(downRaw.skipped),
      expected: rev(downRaw.expected),
    };
  }
  const { chain: _c, ...res } = up;
  void _c;
  return res;
}

/** Start number of the trusted run (null = no clear run). */
export function bestRunStart(codes: Array<string | undefined>): { start: number; matches: number; width: number } | null {
  const out = codes.map((c) => c?.trim() || undefined);
  const chain = longestChain(out.map((c) => num(c)));
  if (codes.length < 2 || chain.length < Math.max(2, Math.ceil(0.4 * codes.length))) return null;
  return { start: num(out[chain[0]])! - chain[0], matches: chain.length, width: Math.max(...chain.map((k) => out[k]!.length)) };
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


/**
 * Speed review (Dec 18): the SKU an item with none most likely has, from its
 * neighbours in shot order (Sel shoots and numbers items in order). Only
 * offered when the neighbours agree with no skip between them (1792, ?, 1794
 * -> 1793), or a direct neighbour on one side when the other side has none.
 * Never a number another item already has. A suggestion only: the seller
 * confirms it with one tap; nothing lists under a guessed number.
 */
export function skuFromNeighbors(skus: Array<string | null | undefined>, i: number): string | null {
  if (skus[i]?.trim()) return null;
  const val = (k: number) => {
    const s = skus[k]?.trim();
    return s && /^\d{1,9}$/.test(s) ? { v: Number(s), w: s.length } : null;
  };
  let k = i - 1;
  while (k >= 0 && !skus[k]?.trim()) k--;
  let m = i + 1;
  while (m < skus.length && !skus[m]?.trim()) m++;
  const prev = k >= 0 ? val(k) : null;
  const next = m < skus.length ? val(m) : null;
  let guess: { v: number; w: number } | null = null;
  if (prev && next) {
    // Neighbours must fit a plain run across the gap (no skip, no misread).
    if (next.v - prev.v === m - k) guess = { v: prev.v + (i - k), w: prev.w };
  } else if (prev && !next && i - k === 1 && (m >= skus.length || !skus[m]?.trim())) {
    guess = { v: prev.v + 1, w: prev.w };
  } else if (next && !prev && m - i === 1) {
    guess = next.v - 1 >= 0 ? { v: next.v - 1, w: next.w } : null;
  }
  if (!guess) return null;
  const s = String(guess.v).padStart(guess.w, "0");
  return skus.some((x) => x?.trim() === s) ? null : s;
}

/**
 * The number offered for every item without a SKU, all worked out together
 * (Dec 31, 2026: two items between 1951 and 1954 were both offered 1952,
 * because one of them had the other's SKU photo). A gap that fits the row
 * exactly is numbered by the row; else the SKU photo's place in the run, else
 * what the photo reads. Never a number another item has or is being offered.
 * Offers only: nothing is numbered until the seller taps.
 */
export function suggestSkus(skus: Array<string | null | undefined>, photos: Array<{ expected?: string | null; read?: string | null } | null | undefined>): Array<string | null> {
  const used = new Set(skus.map((s) => s?.trim()).filter((s): s is string => !!s));
  const open = skus.map((s, i) => (s?.trim() ? -1 : i)).filter((i) => i >= 0);
  const out: Array<string | null> = skus.map(() => null);
  const offer = (i: number, v: string | null | undefined) => {
    if (out[i] || !v || used.has(v)) return;
    out[i] = v;
    used.add(v);
  };
  for (const i of open) offer(i, skuFromNeighbors(skus, i));
  for (const i of open) offer(i, photos[i]?.expected);
  for (const i of open) offer(i, photos[i]?.read);
  return out;
}
