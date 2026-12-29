// Scheduled listings: Home card + Scheduled screen (Sel, Dec 18, 2026).
//
// Sel scheduled a batch, then saw half the items carried the number written
// on the bag in the photos instead of the next numbers in the run, and
// couldn't find the scheduled items from Home. Pure rules here (tested);
// server reads in /api/scheduled/*, eBay calls in /api/ebay/scheduled.

import { inSkuOrder } from "@/lib/sku-order";
import { normSku } from "@/lib/sku-live-core";

export interface ScheduledRow {
  listingId: string;
  draftId: string | null;
  sku: string | null;
  title: string;
  thumbnail: string | null;
  price: number | null;
  /** When it goes live (ISO). */
  startTime: string | null;
}

export interface ScheduledSummary {
  count: number;
  first: string | null;
  last: string | null;
}

/** Only rows still waiting to go live count. */
export function upcoming<T extends { startTime: string | null }>(rows: T[], now = Date.now()): T[] {
  return rows.filter((r) => {
    const t = r.startTime ? Date.parse(r.startTime) : NaN;
    return Number.isFinite(t) && t > now;
  });
}

export function byStartTime<T extends { startTime: string | null; sku?: string | null }>(rows: T[]): T[] {
  const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return [...rows].sort((a, b) => {
    const ta = a.startTime ? Date.parse(a.startTime) : Infinity;
    const tb = b.startTime ? Date.parse(b.startTime) : Infinity;
    if (ta !== tb) return ta - tb;
    return coll.compare(a.sku ?? "", b.sku ?? "");
  });
}

export function scheduledSummary(rows: Array<{ startTime: string | null }>, now = Date.now()): ScheduledSummary {
  const times = upcoming(rows, now).map((r) => Date.parse(r.startTime!)).sort((a, b) => a - b);
  return {
    count: times.length,
    first: times.length ? new Date(times[0]).toISOString() : null,
    last: times.length ? new Date(times[times.length - 1]).toISOString() : null,
  };
}

function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Tomorrow", or "Mon, Dec 21" (phone's own time zone). */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const diff = Math.round((dayStart(d) - dayStart(now)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Home card line: "first goes live 3:15 PM" / "Today 4 · Tomorrow 2". */
export function homeDetail(rows: Array<{ startTime: string | null }>, now = new Date()): string {
  const up = upcoming(rows, now.getTime());
  if (!up.length) return "";
  const days = new Map<string, number>();
  for (const r of byStartTime(up)) {
    const k = dayLabel(r.startTime!, now);
    days.set(k, (days.get(k) ?? 0) + 1);
  }
  const s = scheduledSummary(up, now.getTime());
  if (days.size > 1) return [...days].map(([k, n]) => `${k} ${n}`).join(" · ");
  const day = [...days.keys()][0];
  const when = day === "Today" ? "" : `${day} `;
  return s.first === s.last
    ? `goes live ${when}${timeLabel(s.first!)}`
    : `first goes live ${when}${timeLabel(s.first!)}, last ${timeLabel(s.last!)}`;
}

/** Rows grouped by go-live day, in go-live order. */
export function groupByDay<T extends { startTime: string | null; sku?: string | null }>(rows: T[], now = new Date()): Array<{ label: string; rows: T[] }> {
  const out: Array<{ label: string; rows: T[] }> = [];
  for (const r of byStartTime(rows)) {
    const label = r.startTime ? dayLabel(r.startTime, now) : "No time";
    const last = out[out.length - 1];
    if (last && last.label === label) last.rows.push(r);
    else out.push({ label, rows: [r] });
  }
  return out;
}

// ── Renumber in order ──────────────────────────────────────────────

export interface SkuChange { draftId: string; listingId: string; from: string | null; to: string }

/** SKUs are letters and digits only, max 50 (same rule as every SKU box). */
export function cleanSku(v: string): string {
  return v.replace(/[^a-zA-Z0-9]/g, "").slice(0, 50);
}

/**
 * Picked rows (in the order shown: go-live order) get start, start+1, …
 * Keeps leading zeros' width ("0042" → "0043"). Rows without a draft can't
 * be renumbered here (they weren't made in Listflow). Null = bad start.
 */
export function renumberPlan(rows: ScheduledRow[], start: string): SkuChange[] | null {
  const s = start.trim();
  if (!/^\d{1,12}$/.test(s)) return null;
  const width = s.length;
  const base = Number(s);
  const out: SkuChange[] = [];
  let k = 0;
  for (const r of rows) {
    if (!r.draftId) continue;
    const to = String(base + k).padStart(width, "0");
    k += 1;
    if (normSku(r.sku) === normSku(to)) continue;
    out.push({ draftId: r.draftId, listingId: r.listingId, from: r.sku, to });
  }
  return out;
}

/** New SKUs that appear twice in one plan. */
export function duplicateTargets(changes: Array<{ to: string }>): Set<string> {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const c of changes) {
    const k = normSku(c.to);
    if (seen.has(k)) dup.add(k);
    seen.add(k);
  }
  return dup;
}

/**
 * Order to save a plan in so no step needs a number another item in the
 * plan still holds (the database allows each SKU once per seller): an item
 * goes after whichever item currently holds its new number. Cycles (a swap)
 * can't be ordered: those come back in `stuck`.
 */
export function applyOrder(changes: SkuChange[]): { order: SkuChange[]; stuck: SkuChange[] } {
  const pending = [...changes];
  const order: SkuChange[] = [];
  let progress = true;
  while (pending.length && progress) {
    progress = false;
    for (let i = 0; i < pending.length; i++) {
      const c = pending[i];
      const blocked = pending.some((o) => o !== c && normSku(o.from) === normSku(c.to));
      if (blocked) continue;
      order.push(c);
      pending.splice(i, 1);
      i -= 1;
      progress = true;
    }
  }
  return { order, stuck: pending };
}

// ── Times back in SKU order ────────────────────────────────────────

export interface TimeMove { listingId: string; from: string; to: string }

/**
 * Same go-live slots, handed out again in SKU order, so the store's newest
 * list reads in shelf order. Items going live within `minAheadMs` (eBay
 * won't take a new time that close) keep their slot and are left out.
 * Rows without a SKU keep theirs too. Empty = already in order.
 */
export function reorderPlan(rows: ScheduledRow[], now = Date.now(), minAheadMs = 15 * 60_000): TimeMove[] {
  const movable = rows.filter((r) => r.sku && r.startTime && Date.parse(r.startTime) - now >= minAheadMs);
  if (movable.length < 2) return [];
  const slots = movable.map((r) => r.startTime!).sort((a, b) => Date.parse(a) - Date.parse(b));
  const sorted = inSkuOrder(movable.map((_, i) => i), (i) => movable[i].sku).map((i) => movable[i]);
  const moves: TimeMove[] = [];
  sorted.forEach((r, k) => {
    if (Date.parse(r.startTime!) !== Date.parse(slots[k])) moves.push({ listingId: r.listingId, from: r.startTime!, to: slots[k] });
  });
  return moves;
}
