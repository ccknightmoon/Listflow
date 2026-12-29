// Speed plan P1-1: automatic SKU-card split, ON by default.
//
// Sel shoots a numbered SKU card for every item -- sometimes as the FIRST
// photo of the item, sometimes as the LAST (he didn't say which, so both are
// supported). The AI marks which photos are cards and reads the number
// (/api/detect-item-dividers); this file decides, per batch, whether the
// cards open or close their items, builds the groups (cards are never
// listing photos) and learns his habit for the ambiguous batches.
// Pure functions only -- tested in sku-markers.test.ts.

export type SkuCardMode = "auto" | "first" | "last" | "off";
export type CardPosition = "first" | "last";

export interface Marker { index: number; code: string }

export interface CardStats { first: number; last: number }

/**
 * An item with more photos than this is never started by itself (was 14,
 * which flagged real 16-photo jackets). The split self-check
 * (split-check.ts) finds missed cards from pauses and card numbers instead.
 */
export const MISSING_MARKER_PHOTOS = 30;

export function parseSkuCardMode(v: unknown): SkuCardMode {
  return v === "first" || v === "last" || v === "off" || v === "auto" ? v : "auto";
}

export function parseCardStats(v: unknown): CardStats {
  const o = (v ?? {}) as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.min(Math.floor(x), 1_000_000) : 0);
  return { first: n(o.first), last: n(o.last) };
}

/** Learned habit: needs 3+ batches and a 75%+ majority. */
export function learnedPosition(stats: CardStats | null | undefined): CardPosition | null {
  if (!stats) return null;
  const total = stats.first + stats.last;
  if (total < 3) return null;
  if (stats.first / total >= 0.75) return "first";
  if (stats.last / total >= 0.75) return "last";
  return null;
}

export interface PositionDecision {
  position: CardPosition;
  /** Why (shown nowhere critical; logged + tested). */
  reason: "setting" | "structure" | "timing" | "learned" | "default";
}

/**
 * Which end of an item the cards are on, for this batch.
 * 1. Settings "Always first/last" wins.
 * 2. Structure: a card at the very start (nothing before it) and photos
 *    after the last card = cards open items; the mirror = cards close items.
 * 3. Timing: a card shot just before an item's photos sits closer in time to
 *    the next photo than to the previous one (and vice versa).
 * 4. What this seller usually does (3+ batches, 75%+).
 * 5. Last (Listflow's original divider rule).
 */
export function inferCardPosition(
  markers: Marker[],
  total: number,
  opts: { mode?: SkuCardMode; times?: Array<number | null | undefined>; stats?: CardStats | null } = {},
): PositionDecision | null {
  const idx = [...new Set(markers.map((m) => m.index).filter((i) => Number.isInteger(i) && i >= 0 && i < total))].sort((a, b) => a - b);
  if (!idx.length) return null;
  if (opts.mode === "first" || opts.mode === "last") return { position: opts.mode, reason: "setting" };
  const lead = idx[0];
  const trail = total - 1 - idx[idx.length - 1];
  if (lead === 0 && trail > 0) return { position: "first", reason: "structure" };
  if (trail === 0 && lead > 0) return { position: "last", reason: "structure" };

  const t = opts.times;
  if (t && t.length === total) {
    let first = 0, last = 0;
    for (const m of idx) {
      const a = m > 0 ? t[m - 1] : null, here = t[m], b = m < total - 1 ? t[m + 1] : null;
      if (typeof here !== "number" || typeof a !== "number" || typeof b !== "number") continue;
      const before = here - a, after = b - here;
      if (before < 0 || after < 0) continue;
      // Clear difference only (2x and 3 s+): close to the next photo = opens it.
      if (before >= after * 2 && before - after >= 3_000) first++;
      else if (after >= before * 2 && after - before >= 3_000) last++;
    }
    const votes = first + last;
    if (votes >= 2 || (votes === 1 && idx.length === 1)) {
      if (first / votes >= 0.7) return { position: "first", reason: "timing" };
      if (last / votes >= 0.7) return { position: "last", reason: "timing" };
    }
  }
  const learned = learnedPosition(opts.stats);
  if (learned) return { position: learned, reason: "learned" };
  return { position: "last", reason: "default" };
}

export interface SkuGroups {
  groups: number[][];
  /** group index -> SKU read from its card. */
  skuByGroupIndex: Record<number, string>;
  /** Card photos (never listing photos). */
  cardPhotos: number[];
  /** Group indexes that look like a missed card (too many photos). */
  tooBig: number[];
}

/** Pure: groups from card photos. Cards are dropped from the items; the SKU goes to the item they open/close. */
export function buildSkuGroups(markers: Marker[], total: number, position: CardPosition): SkuGroups {
  const byIdx = new Map<number, string>();
  for (const m of markers) if (Number.isInteger(m.index) && m.index >= 0 && m.index < total && !byIdx.has(m.index)) byIdx.set(m.index, String(m.code ?? "").trim());
  const cards = [...byIdx.keys()].sort((a, b) => a - b);
  const groups: number[][] = [];
  const sku: Record<number, string> = {};
  let current: number[] = [];
  let currentCode: string | null = null;
  const close = (code: string | null) => {
    if (current.length) {
      if (code) sku[groups.length] = code;
      groups.push(current);
    }
    current = [];
  };
  for (let i = 0; i < total; i++) {
    const code = byIdx.get(i);
    if (code === undefined) {
      current.push(i);
      continue;
    }
    if (position === "last") {
      close(code || null);
    } else {
      close(currentCode);
      currentCode = code || null;
    }
  }
  close(position === "first" ? currentCode : null);
  const tooBig = groups.map((g, k) => (g.length > MISSING_MARKER_PHOTOS ? k : -1)).filter((k) => k >= 0);
  return { groups, skuByGroupIndex: sku, cardPhotos: cards, tooBig };
}

/** Pure: add this batch's decision to the learned habit (only real evidence counts, not the default/learned guess). */
export function recordCardPosition(stats: CardStats | null | undefined, d: PositionDecision | null): CardStats {
  const s = parseCardStats(stats);
  if (!d || (d.reason !== "structure" && d.reason !== "timing")) return s;
  return { ...s, [d.position]: s[d.position] + 1 };
}

/** One plain-English line for the review screen. */
export function skuSplitNotice(g: SkuGroups, d: PositionDecision): string {
  const n = g.groups.length;
  const where = d.position === "first" ? "first" : "last";
  const base = `Split into ${n} item${n === 1 ? "" : "s"} by ${g.cardPhotos.length} SKU photo${g.cardPhotos.length === 1 ? "" : "s"} (card = ${where} photo of each item; cards aren't listing photos).`;
  // Big items are explained by the split self-check (split-check.ts), not here.
  return base;
}

/**
 * Pure: is this split clean enough to skip the "check the groups" screen
 * and start analysing straight away? Every item has a SKU, none is huge,
 * and no SKU repeats.
 */
export function isCleanSplit(g: SkuGroups): boolean {
  if (!g.groups.length || g.tooBig.length) return false;
  const codes = g.groups.map((_, k) => g.skuByGroupIndex[k]);
  if (codes.some((c) => !c)) return false;
  return new Set(codes).size === codes.length;
}
