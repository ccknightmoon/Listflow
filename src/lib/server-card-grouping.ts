// SKU-card grouping on the server queue (iPhone shortcut and "Finish without
// me"), Dec 12, 2026. Same rules as the Batch Upload screen: cards split the
// photos into items and give each its SKU, the card numbers are checked as
// one run, and the one-garment-per-item rules (group-consistency.ts) look
// for mix-ups. Nobody is watching here, so NOTHING is moved or split by
// itself: an item with any doubt is saved as a draft marked "check the
// photos", which blocks listing (and auto-list) until the seller looks.
// Pure: tested in server-card-grouping.test.ts.
import { buildSkuGroups, inferCardPosition, type CardStats, type Marker, type SkuCardMode } from "@/lib/sku-markers";
import { solveSkuRun } from "@/lib/sku-run";
import { settleGroups } from "@/lib/group-consistency";
import { suspectText, type GroupLearn } from "@/lib/split-check";
import type { Fingerprint } from "@/lib/photo-fingerprint";

export const CARD_SCAN_CHUNK = 15;

export interface CardScanState {
  cursor: number;
  markers: Marker[];
  prints: Array<Fingerprint | null>;
  unread: number[];
}

export function initialCardScan(total: number): CardScanState {
  return { cursor: 0, markers: [], prints: new Array(total).fill(null), unread: [] };
}

export function nextCardChunk(s: CardScanState, total: number, size = CARD_SCAN_CHUNK): number[] {
  const out: number[] = [];
  for (let i = s.cursor; i < Math.min(s.cursor + size, total); i++) out.push(i);
  return out;
}

/** Folds one chunk's answer (local indices) in; null answer = those photos couldn't be checked. */
export function applyCardChunk(
  s: CardScanState,
  chunk: number[],
  answer: { markers: Array<{ index: number; code: string }>; fingerprints: Array<Fingerprint | null> } | null,
): CardScanState {
  const next: CardScanState = { cursor: s.cursor + chunk.length, markers: [...s.markers], prints: [...s.prints], unread: [...s.unread] };
  if (!answer) {
    next.unread.push(...chunk);
    return next;
  }
  for (const m of answer.markers) {
    const g = chunk[m.index];
    if (g !== undefined && !next.markers.some((x) => x.index === g)) next.markers.push({ index: g, code: m.code });
  }
  answer.fingerprints.forEach((f, k) => { if (chunk[k] !== undefined) next.prints[chunk[k]] = f ?? null; });
  next.markers.sort((a, b) => a.index - b.index);
  return next;
}

export interface PlannedItem {
  /** Photo indexes in the batch, in order (cards left out). */
  photos: number[];
  sku?: string;
  /** The SKU photo of this item (index in the batch), shown on the review card. */
  card?: number;
  /** Photos may be mixed: the draft is held ("check the photos") until the seller looks. */
  check?: string;
  /** SKU doubt only (shown on the batch, doesn't hold the draft). */
  skuNote?: string;
}

export function planCardItems(input: {
  total: number;
  scan: CardScanState;
  times?: Array<number | null> | null;
  mode?: SkuCardMode;
  stats?: CardStats | null;
  learn?: GroupLearn | null;
  /** SKUs other drafts already hold (never renumbered onto). */
  used?: Set<string>;
}): { items: PlannedItem[]; position: "first" | "last"; fixedSkus: number } | null {
  const { total, scan } = input;
  const decision = inferCardPosition(scan.markers, total, { mode: input.mode, times: input.times ?? undefined, stats: input.stats });
  if (!decision) return null;
  const split = buildSkuGroups(scan.markers, total, decision.position);
  const reads = split.groups.map((_, k) => split.skuByGroupIndex[k]);
  const run = solveSkuRun(reads, { used: input.used });
  const settled = settleGroups({
    groups: split.groups, codes: run.codes, fps: scan.prints, times: input.times ?? null,
    position: decision.position, learn: input.learn ?? null, unread: scan.unread, autoFix: false,
  });
  const checks = new Map<number, string[]>();
  for (const s of settled.suspects) checks.set(s.group, [...(checks.get(s.group) ?? []), suspectText(s, settled.codes)]);
  const skuNotes = new Map<number, string>();
  for (const k of run.doubtful) skuNotes.set(k, `SKU ${settled.codes[k] ?? "?"} didn't fit the run of card numbers: check the card.`);
  // The same SKU twice: keep the first, the later one is saved without it.
  const seen = new Set<string>();
  const items = settled.groups.map((photos, k) => {
    let sku = settled.codes[k];
    if (sku && seen.has(sku)) {
      skuNotes.set(k, `SKU ${sku} was on two cards, so this item was saved without one.`);
      sku = undefined;
    }
    if (sku) seen.add(sku);
    const c = checks.get(k);
    const sn = skuNotes.get(k);
    const at = photos.length ? (decision.position === "last" ? Math.max(...photos) + 1 : Math.min(...photos) - 1) : -1;
    const card = scan.markers.some((m) => m.index === at) ? at : undefined;
    return { photos, ...(sku ? { sku } : {}), ...(card !== undefined ? { card } : {}), ...(c ? { check: c.join(" ") } : {}), ...(sn ? { skuNote: sn } : {}) };
  }).filter((it) => it.photos.length > 0);
  return { items, position: decision.position, fixedSkus: run.fixed.length };
}
