// Shared with src/app/store/page.tsx (the "Stale" badge/filter) and
// src/app/dashboard/page.tsx (the Dashboard's stale-listings count tile,
// added later) so the threshold and the day-math live in exactly one
// place -- both used to only exist inside store/page.tsx, so a dashboard
// count that used its own copy could silently drift from what /store
// itself considers stale.

// An active listing sitting this long with no sale is a real, actionable
// signal to a reseller (eBay's own search ranking rewards freshness, and a
// stale listing is the natural next thing to price-drop or refresh) -- flag
// it rather than let it silently sit unnoticed among newer listings.
export const STALE_DAYS_THRESHOLD = 30;

export function daysSinceDate(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const ms = Date.now() - new Date(dateStr).getTime();
  if (isNaN(ms)) return null;
  return Math.floor(ms / 86400000);
}

export function isStale(startTime: string | null): boolean {
  const d = daysSinceDate(startTime);
  return d !== null && d >= STALE_DAYS_THRESHOLD;
}

// ------------------------------------------------ age chips (Dec 2026)
// Inventory → Live used to have one fixed "30+ days" stale filter, and the
// bulk "Lower prices on all N stale" button acted on all of it (1,019 items
// in Sel's store when he meant the 90+ day ones). Now the stale view has
// age chips, and the bulk action applies to exactly what's shown.

export const AGE_CHIPS = [30, 60, 90, 180] as const;
/** The stale view opened from Inventory's own chip (the bulk-price entry point). */
export const BULK_DEFAULT_AGE = 90;
/** Home's "Stale listings" link keeps the long-standing 30+. */
export const HOME_DEFAULT_AGE = STALE_DAYS_THRESHOLD;
export const MAX_CUSTOM_AGE = 3650;

export interface AgeFilterItem {
  startTime: string | null;
  watchCount?: number | null;
}

export interface StaleFilter {
  /** Listed at least this many days. */
  minDays: number;
  /** Optional: listed fewer than this many days (e.g. "turned 30 this week" = 30 to 37). */
  maxDays?: number | null;
  /** Only listings eBay reports 0 watchers for (unknown counts are left out). */
  zeroWatchersOnly?: boolean;
  /** Leave out anything listed in the last N days (0/undefined = off). */
  skipRecentDays?: number | null;
}

export function daysListed(startTime: string | null, now: number = Date.now()): number | null {
  if (!startTime) return null;
  const t = new Date(startTime).getTime();
  if (isNaN(t)) return null;
  return Math.floor((now - t) / 86400000);
}

/** "90" → 90; junk, 0 or negatives → null. Capped at 10 years. */
export function parseAgeDays(v: string | number | null | undefined): number | null {
  const n = typeof v === "number" ? v : parseInt(String(v ?? "").trim(), 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(Math.floor(n), MAX_CUSTOM_AGE);
}

/** Everything except the age itself: the watcher and "skip recent" toggles. */
export function passesStaleToggles(l: AgeFilterItem, f: Omit<StaleFilter, "minDays">, now: number = Date.now()): boolean {
  if (f.zeroWatchersOnly && l.watchCount !== 0) return false;
  if (f.skipRecentDays && f.skipRecentDays > 0) {
    const d = daysListed(l.startTime, now);
    if (d === null || d < f.skipRecentDays) return false;
  }
  return true;
}

export function matchesStaleFilter(l: AgeFilterItem, f: StaleFilter, now: number = Date.now()): boolean {
  const d = daysListed(l.startTime, now);
  return d !== null && d >= f.minDays && (f.maxDays == null || d < f.maxDays) && passesStaleToggles(l, f, now);
}

/** Count per age chip (plus any custom age), over already-searched items. */
export function countByAge(items: AgeFilterItem[], ages: readonly number[], toggles: Omit<StaleFilter, "minDays"> = {}, now: number = Date.now()): Map<number, number> {
  const out = new Map<number, number>(ages.map((a) => [a, 0]));
  for (const l of items) {
    if (!passesStaleToggles(l, toggles, now)) continue;
    const d = daysListed(l.startTime, now);
    if (d === null) continue;
    for (const a of ages) if (d >= a) out.set(a, (out.get(a) ?? 0) + 1);
  }
  return out;
}

/** Any listing with a known watcher count? (The 0-watchers toggle only shows then.) */
export function hasWatcherData(items: AgeFilterItem[]): boolean {
  return items.some((l) => typeof l.watchCount === "number" && Number.isFinite(l.watchCount));
}

/** The bulk button's label — always the exact number it will act on. */
export function bulkLowerLabel(count: number, f: StaleFilter, search?: string): string {
  const n = count.toLocaleString("en-US");
  const parts = [`listed ${f.minDays}+ days`];
  if (f.zeroWatchersOnly) parts.push("0 watchers");
  const q = (search ?? "").trim();
  return `Lower prices on ${n} ${parts.join(", ")}${q ? ` matching “${q}”` : ""}`;
}
