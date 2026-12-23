"use client";

// How many changes wait for the seller's OK. Shared by Home, the bottom bar
// and the sidebar, so one screen makes one small request (a count of the
// seller's own open requests; no eBay call).
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getPageCache, setPageCache } from "@/lib/page-cache";

const KEY = "approvals:waiting";
const FRESH_MS = 30_000;
let inFlight: Promise<number | null> | null = null;

export function fetchApprovalsWaiting(force = false): Promise<number | null> {
  const kept = force ? undefined : getPageCache<number>(KEY, FRESH_MS);
  if (kept !== undefined) return Promise.resolve(kept);
  inFlight ??= apiFetch<{ waiting?: number }>("/api/automation/proposals?count=1", { redirectOnUnauthorized: false })
    .then((r) => { const n = r.waiting ?? 0; setPageCache(KEY, n); return n; }, () => null)
    .finally(() => { inFlight = null; });
  return inFlight;
}

/** null = not known yet. Off (signed-out screens) = never asks. */
export function useApprovalsWaiting(on = true): number | null {
  const pathname = usePathname();
  const last = useRef<string | null>(null);
  const [n, setN] = useState<number | null>(() => getPageCache<number>(KEY) ?? null);
  useEffect(() => {
    // Coming from Approvals the number has probably just changed.
    const force = last.current === "/approvals";
    last.current = pathname;
    if (!on) return;
    let off = false;
    void fetchApprovalsWaiting(force).then((v) => { if (!off && v !== null) setN(v); });
    return () => { off = true; };
  }, [on, pathname]);
  return n;
}
