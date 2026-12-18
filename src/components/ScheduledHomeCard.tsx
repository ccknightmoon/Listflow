"use client";

// Home: "6 scheduled · first goes live 3:15 PM, last 3:20 PM" while listings
// wait to go live on eBay (Sel, Dec 18, 2026). One tap opens the Scheduled
// list, where SKUs and times can be fixed. Hidden when nothing is scheduled.
// Reads Listflow's own drafts (no eBay call), so it shows right away.
import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarClock, ChevronRight } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { homeDetail, upcoming, type ScheduledRow } from "@/lib/scheduled-list";

const CACHE_KEY = "home:scheduled";

export default function ScheduledHomeCard() {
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
  const live = upcoming(rows, now.getTime());
  if (!live.length) return null;
  return (
    <Link href="/inventory?status=scheduled" className="card p-3 mb-2 flex items-center gap-3 min-h-[52px]" data-testid="scheduled-home">
      <CalendarClock className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
      <span className="flex-1 min-w-0 text-sm font-semibold">
        {live.length} scheduled{" "}
        <span className="font-normal" style={{ color: "var(--text-secondary)" }}>· {homeDetail(live, now)}</span>
      </span>
      <ChevronRight className="w-4 h-4 shrink-0" />
    </Link>
  );
}
