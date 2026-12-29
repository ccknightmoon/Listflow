"use client";

// Home: "6 scheduled · first goes live 3:15 PM, last 3:20 PM" while listings
// wait to go live on eBay (Sel, Dec 18, 2026): a quiet line under the to-do
// list that opens the Scheduled list. Reads Listflow's own drafts (no eBay
// call), so it shows right away.
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { homeDetail, upcoming, type ScheduledRow } from "@/lib/scheduled-list";

const CACHE_KEY = "home:scheduled";

/** null when nothing is scheduled. */
export function scheduledLine(rows: ScheduledRow[], now: Date): string | null {
  const live = upcoming(rows, now.getTime());
  return live.length ? `${live.length} scheduled · ${homeDetail(live, now)}` : null;
}

export function useScheduledLine(): string | null {
  const [rows, setRows] = useState<ScheduledRow[]>(() => getPageCache<ScheduledRow[]>(CACHE_KEY) ?? []);
  // Re-render each minute so a listing that went live drops off.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let off = false;
    apiFetch<{ items?: ScheduledRow[] }>("/api/scheduled").then((r) => {
      if (off) return;
      const items = r.items ?? [];
      setRows(items);
      setPageCache(CACHE_KEY, items);
    }, () => {});
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => { off = true; clearInterval(t); };
  }, []);
  return scheduledLine(rows, now);
}
