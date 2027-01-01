"use client";

// How many changes wait for the seller's OK. Shared by Home, the bottom bar
// and the sidebar, so one screen makes one small request (a count of the
// seller's own open requests; no eBay call).
import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getPageCache, setPageCache } from "@/lib/page-cache";

const KEY = "approvals:waiting";
const FRESH_MS = 30_000;
let inFlight: Promise<number | null> | null = null;

// The last known count. The server and a page's first paint always start from
// "not known": the menu can have the answer before Home has finished loading,
// and Home would then paint something other than what the server sent.
let current: number | null = null;
/** Of those, offers to watchers (their own row on Home). */
let currentOffers: number | null = null;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const setCurrent = (n: number, offers: number) => { if (n !== current || offers !== currentOffers) { current = n; currentOffers = offers; listeners.forEach((l) => l()); } };

export function fetchApprovalsWaiting(force = false): Promise<number | null> {
  const kept = force ? undefined : getPageCache<number>(KEY, FRESH_MS);
  if (kept !== undefined) return Promise.resolve(kept);
  inFlight ??= apiFetch<{ waiting?: number; offers?: number }>("/api/automation/proposals?count=1", { redirectOnUnauthorized: false })
    .then((r) => { const n = r.waiting ?? 0; setPageCache(KEY, n); setCurrent(n, r.offers ?? 0); return n; }, () => null)
    .finally(() => { inFlight = null; });
  return inFlight;
}

/** null = not known yet. Off (signed-out screens) = never asks. */
export function useApprovalsWaiting(on = true): number | null {
  const pathname = usePathname();
  const last = useRef<string | null>(null);
  const n = useSyncExternalStore(subscribe, () => current, () => null);
  useEffect(() => {
    // Coming from Approvals the number has probably just changed.
    const force = last.current === "/approvals";
    last.current = pathname;
    if (!on) return;
    void fetchApprovalsWaiting(force);
  }, [on, pathname]);
  return n;
}

/** Offers to watchers ready to send; read together with useApprovalsWaiting. */
export function useOffersWaiting(): number | null {
  return useSyncExternalStore(subscribe, () => currentOffers, () => null);
}
