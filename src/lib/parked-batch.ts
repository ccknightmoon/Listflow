"use client";
// A batch set aside by new photos: its items finish into Drafts (drafts it
// already had, plus the server finishing the rest). Home links there.
const PARKED_KEY = "listflow:parked-batch";
const PARKED_MS = 3 * 86_400_000;
export function rememberParkedBatch(count: number, now = Date.now()) {
  if (count <= 0) return;
  try { localStorage.setItem(PARKED_KEY, JSON.stringify({ count, at: now })); } catch { /* private mode */ }
}
export function readParkedBatch(now = Date.now()): number {
  try {
    const v = JSON.parse(localStorage.getItem(PARKED_KEY) ?? "null") as { count?: number; at?: number } | null;
    return v && typeof v.count === "number" && typeof v.at === "number" && now - v.at < PARKED_MS ? v.count : 0;
  } catch { return 0; }
}
export function forgetParkedBatch() {
  try { localStorage.removeItem(PARKED_KEY); } catch { /* ignore */ }
}
