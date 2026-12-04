// "Undo last price change" for bulk price drops (Dec 2026).
//
// When a price drop is applied, the previous price of every listing in it is
// kept for UNDO_WINDOW_DAYS (server table price_change_batches, migration 056,
// plus a copy on this device in case the table isn't there yet). Undo puts
// each listing back to its old price with the same eBay revise call a normal
// price change uses -- but only listings whose price is still the one this
// change set: anything that failed, sold, ended or was re-priced since is
// left alone.

export const UNDO_WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;
const LOCAL_KEY = "listflow:last-price-change";

export interface PriceChangeItem {
  listingId: string;
  draftId?: string | null;
  title: string;
  from: number;
  to: number;
}

export interface PriceChangeRecord {
  id: string;
  createdAt: string;
  items: PriceChangeItem[];
  undoneAt?: string | null;
}

const c = (n: number) => Math.round(n * 100);

export function buildPriceChangeRecord(
  id: string,
  rows: Array<{ id: string; title: string; from: number | null; to: number | null }>,
  draftIds: Map<string, string | null | undefined>,
  now: Date = new Date(),
): PriceChangeRecord | null {
  const items: PriceChangeItem[] = [];
  for (const r of rows) {
    if (r.from == null || r.to == null || c(r.to) === c(r.from)) continue;
    items.push({ listingId: r.id, draftId: draftIds.get(r.id) ?? null, title: r.title, from: r.from, to: r.to });
  }
  return items.length ? { id, createdAt: now.toISOString(), items } : null;
}

export function isUndoable(rec: PriceChangeRecord | null | undefined, now: number = Date.now()): rec is PriceChangeRecord {
  if (!rec || rec.undoneAt || !Array.isArray(rec.items) || rec.items.length === 0) return false;
  const t = Date.parse(rec.createdAt);
  return Number.isFinite(t) && now - t < UNDO_WINDOW_DAYS * DAY_MS;
}

/**
 * Which listings to put back. `current` = listingId -> live price now
 * (missing = no longer active). Restores only when the live price is still
 * exactly the price this change set.
 */
export function planUndo(rec: PriceChangeRecord, current: Map<string, number | null | undefined>): { restore: PriceChangeItem[]; skipped: number } {
  const restore: PriceChangeItem[] = [];
  for (const it of rec.items) {
    const now = current.get(it.listingId);
    if (now != null && Number.isFinite(now) && c(now) === c(it.to)) restore.push(it);
  }
  return { restore, skipped: rec.items.length - restore.length };
}

/** Validates a record sent to the API (or read back from this device). */
export function parsePriceChangeRecord(v: unknown): PriceChangeRecord | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(o.id)) return null;
  if (typeof o.createdAt !== "string" || !Number.isFinite(Date.parse(o.createdAt))) return null;
  if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > 5000) return null;
  const items: PriceChangeItem[] = [];
  for (const raw of o.items) {
    if (!raw || typeof raw !== "object") return null;
    const i = raw as Record<string, unknown>;
    if (typeof i.listingId !== "string" || !/^\d{9,19}$/.test(i.listingId)) return null;
    if (typeof i.from !== "number" || !Number.isFinite(i.from) || i.from <= 0 || i.from > 1_000_000) return null;
    if (typeof i.to !== "number" || !Number.isFinite(i.to) || i.to <= 0 || i.to > 1_000_000) return null;
    items.push({
      listingId: i.listingId,
      draftId: typeof i.draftId === "string" ? i.draftId : null,
      title: typeof i.title === "string" ? i.title.slice(0, 200) : "",
      from: Math.round(i.from * 100) / 100,
      to: Math.round(i.to * 100) / 100,
    });
  }
  return { id: o.id, createdAt: o.createdAt, items, undoneAt: typeof o.undoneAt === "string" ? o.undoneAt : null };
}

// ---------------------------------------------------------------- device copy
export function saveLocalPriceChange(rec: PriceChangeRecord | null): void {
  try {
    if (rec) localStorage.setItem(LOCAL_KEY, JSON.stringify(rec));
    else localStorage.removeItem(LOCAL_KEY);
  } catch { /* private mode / full storage: the server copy still works */ }
}

export function loadLocalPriceChange(): PriceChangeRecord | null {
  try {
    const s = localStorage.getItem(LOCAL_KEY);
    return s ? parsePriceChangeRecord(JSON.parse(s)) : null;
  } catch {
    return null;
  }
}
