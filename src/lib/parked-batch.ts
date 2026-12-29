"use client";
// A batch set aside by new photos: its items finish into Drafts (drafts it
// already had, plus the server finishing the rest). Home links there.
const PARKED_KEY = "listflow:parked-batch";
const PARKED_MS = 3 * 86_400_000;
type Parked = { count?: number; at?: number; draftIds?: string[] };
export function rememberParkedBatch(count: number, now = Date.now(), draftIds: string[] = []) {
  if (count <= 0) return;
  try { localStorage.setItem(PARKED_KEY, JSON.stringify({ count, at: now, draftIds })); } catch { /* private mode */ }
}
export function readParkedBatch(now = Date.now()): number {
  try {
    const v = JSON.parse(localStorage.getItem(PARKED_KEY) ?? "null") as Parked | null;
    return v && typeof v.count === "number" && typeof v.at === "number" && now - v.at < PARKED_MS ? v.count : 0;
  } catch { return 0; }
}
/** How many of its items are still to list, asked from the server (0 and forgotten once none are). */
export async function parkedLeft(now = Date.now()): Promise<number> {
  const count = readParkedBatch(now);
  if (!count) return 0;
  try {
    const ids = (JSON.parse(localStorage.getItem(PARKED_KEY) ?? "null") as Parked | null)?.draftIds ?? [];
    if (!ids.length) { forgetParkedBatch(); return 0; } // nothing to check it with: the drafts are in Drafts anyway
    const res = await fetch(`/api/drafts/status?ids=${encodeURIComponent(ids.join(","))}`, { cache: "no-store" });
    if (!res.ok) return 0;
    const { items } = (await res.json()) as { items?: Array<{ exists: boolean; ebayListingId: string | null }> };
    const left = (items ?? []).filter((i) => i.exists && !i.ebayListingId).length;
    if (items && left === 0) forgetParkedBatch();
    return left;
  } catch { return 0; }
}
export function forgetParkedBatch() {
  try { localStorage.removeItem(PARKED_KEY); } catch { /* ignore */ }
}
