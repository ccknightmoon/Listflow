"use client";

// Loads what src/lib/home-notices.ts needs. Every source is optional: one
// that fails just shows nothing.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/api";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { getServerSyncSnapshot, getSyncSnapshot, subscribeSync } from "@/lib/ebay-sync-client";
import { homeNotices, type HomeNotice, type NoticeSources } from "@/lib/home-notices";

const KEY = "home:notices";
const HEALTH_DISMISSED = "listflow:health-dismissed";
type Loaded = Pick<NoticeSources, "health" | "storage" | "level" | "missingPermissions">;

function dismissedHealth(): string | null {
  try { return localStorage.getItem(HEALTH_DISMISSED); } catch { return null; }
}

export function useHomeNotices(): { notices: HomeNotice[]; dismiss: (key: HomeNotice["key"]) => void } {
  const [loaded, setLoaded] = useState<Loaded>(() => getPageCache<Loaded>(KEY) ?? {});
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot, getServerSyncSnapshot);

  useEffect(() => {
    let off = false;
    const put = (patch: Loaded) => {
      if (off) return;
      setLoaded((prev) => { const next = { ...prev, ...patch }; setPageCache(KEY, next); return next; });
    };
    const get = <T,>(url: string) => apiFetch<T>(url, { redirectOnUnauthorized: false });
    get<NonNullable<Loaded["health"]>>("/api/app-health?summary=1").then((h) => put({ health: h.latest !== dismissedHealth() ? h : null }), () => {});
    get<NonNullable<Loaded["storage"]>>("/api/storage-usage").then((storage) => put({ storage }), () => {});
    get<NonNullable<Loaded["level"]>>("/api/ebay/seller-standards").then((level) => put({ level }), () => {});
    get<{ connected: boolean; missingModernPermissions?: string[] }>("/api/ebay/connection-status").then((r) => put({ missingPermissions: r.connected ? r.missingModernPermissions ?? [] : [] }), () => {});
    return () => { off = true; };
  }, []);

  const dismiss = useCallback((key: HomeNotice["key"]) => {
    if (key !== "health") return;
    setLoaded((prev) => {
      try { if (prev.health?.latest) localStorage.setItem(HEALTH_DISMISSED, prev.health.latest); } catch { /* private mode */ }
      const next = { ...prev, health: null };
      setPageCache(KEY, next);
      return next;
    });
  }, []);

  const autoImport = !!(sync.importStatus?.available && sync.importStatus.enabled);
  const notices = homeNotices({
    ...loaded,
    importFailures: sync.importLoaded && autoImport ? sync.importStatus!.failures.length : 0,
    unlinked: sync.importLoaded && !autoImport ? sync.state?.unlinked?.length ?? 0 : 0,
  });
  return { notices, dismiss };
}
