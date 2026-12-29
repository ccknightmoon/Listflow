"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Shirt } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { ListSkeleton } from "@/components/ui";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { useInventoryEmbed } from "@/components/inventory/InventoryEmbed";
import { onEbayChanged } from "@/lib/ebay-sync-client";
import { ebayItemUrl } from "@/lib/ebay-links";

// Inventory → Sold: what sold on eBay in the last 90 days, newest first.
// Money detail (fees, profit, payouts) stays on the Sales page; this is
// the item view so every item has a place in Inventory.
interface FeedSale { listingId: string; title: string; itemTotal: number; qty: number; soldAt: string; thumbnail: string | null }
interface SoldItem { listingId: string; title: string; total: number; qty: number; soldAt: string; thumbnail: string | null }
const CACHE_KEY = "inventory:sold";
const DAYS = 90;

export default function SoldView() {
  const embed = useInventoryEmbed();
  const [items, setItems] = useState<SoldItem[] | null>(() => getPageCache<SoldItem[]>(CACHE_KEY) ?? null);
  const [error, setError] = useState<{ message: string; connect?: boolean; reconnect?: boolean } | null>(null);

  const [rev, setRev] = useState(0);
  // Background eBay sync saw something sell: refresh.
  useEffect(() => onEbayChanged((s) => { if (s.sold.length) setRev((r) => r + 1); }), []);
  useEffect(() => {
    let cancelled = false;
    // Same cached 90-day feed the Sales page uses (server keeps it 3 min per
    // user), so switching between Sales and Inventory → Sold costs no extra
    // eBay calls. Cancelled/unpaid sales are already left out there.
    apiFetch<{ sales?: FeedSale[]; error?: string; connect?: boolean; reconnect?: boolean }>(`/api/ebay/sales/analytics`)
      .then((r) => {
        if (cancelled) return;
        if (r.error) { setError({ message: r.error, connect: r.connect, reconnect: r.reconnect }); return; }
        const since = Date.now() - DAYS * 86_400_000;
        const list = (r.sales ?? [])
          .filter((s) => Date.parse(s.soldAt) >= since)
          .map((s) => ({ listingId: s.listingId, title: s.title, total: s.itemTotal, qty: s.qty, soldAt: s.soldAt, thumbnail: s.thumbnail }))
          .sort((a, b) => Date.parse(b.soldAt) - Date.parse(a.soldAt));
        setItems(list);
        setPageCache(CACHE_KEY, list);
      })
      .catch((e) => { if (!cancelled) setError({ message: (e as Error).message }); });
    return () => { cancelled = true; };
  }, [rev]);

  // Photos for sold items with no Listflow draft: looked up lazily, first
  // screenful only (the route caches them for hours).
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const missingKey = [...new Set((items ?? []).slice(0, 24).filter((i) => !i.thumbnail && !(i.listingId in thumbs)).map((i) => i.listingId))].join(",");
  useEffect(() => {
    if (!missingKey) return;
    let cancelled = false;
    apiFetch<{ thumbnails?: Record<string, string | null> }>(`/api/ebay/sales/thumbnails?ids=${missingKey}`)
      .then((r) => {
        if (cancelled) return;
        const got: Record<string, string | null> = {};
        for (const id of missingKey.split(",")) got[id] = r.thumbnails?.[id] ?? null;
        setThumbs((prev) => ({ ...prev, ...got }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [missingKey]);

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8">
      {embed?.header}
      {error && (
        <div className="card p-4 text-sm mb-4" role="alert">
          {error.message}
          {(error.connect || error.reconnect) && <a href="/api/ebay/connect" className="underline ml-2 font-medium">{error.connect ? "Connect eBay →" : "Reconnect eBay →"}</a>}
          {!error.connect && !error.reconnect && (
            <button type="button" className="btn text-sm py-1 px-2 ml-2" onClick={() => { setError(null); setRev((r) => r + 1); }}>Retry</button>
          )}
        </div>
      )}
      {!items && !error && <ListSkeleton label="Loading sales…" />}
      {items && (
        <p className="text-sm text-[var(--text-secondary)] mb-3">
          {items.length} sold in the last {DAYS} days · <Link href="/sales" className="underline" style={{ color: "var(--accent-text)" }}>Money & profit on Sales</Link>
        </p>
      )}
      {items && items.length === 0 && <div className="card p-4 text-sm">Nothing sold in the last {DAYS} days yet.</div>}
      <ul className="flex flex-col gap-2 lg:grid lg:grid-cols-2 lg:gap-3">
        {items?.map((i, n) => (
          <li key={`${i.listingId}-${i.soldAt}-${n}`} className="card p-3 flex gap-3 items-center">
            {(i.thumbnail ?? thumbs[i.listingId]) ? (
              // eslint-disable-next-line @next/next/no-img-element -- eBay thumbnail
              <img src={(i.thumbnail ?? thumbs[i.listingId])!} alt="" loading="lazy" decoding="async" className="w-14 h-14 rounded-lg object-cover shrink-0" />
            ) : (
              <div className="w-14 h-14 rounded-lg shrink-0 flex items-center justify-center" style={{ background: "var(--glass)" }}><Shirt className="w-5 h-5 text-[var(--text-tertiary)]" /></div>
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold truncate">{i.title}</p>
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                <span className="font-medium" style={{ color: "var(--success, var(--accent))" }}>Sold</span>
                {" · "}{formatMoney(i.total)}{i.qty > 1 ? ` (${i.qty})` : ""}
                {" · "}{new Date(i.soldAt).toLocaleDateString([], { month: "short", day: "numeric" })}
              </p>
            </div>
            {ebayItemUrl(i.listingId) && (
              <a href={ebayItemUrl(i.listingId)!} target="_blank" rel="noreferrer" className="btn text-sm" aria-label="View on eBay"><ExternalLink className="w-3.5 h-3.5" /></a>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
