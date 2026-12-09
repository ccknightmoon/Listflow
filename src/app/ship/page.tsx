"use client";

import { ListSkeleton } from "@/components/ui";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { goBack } from "@/lib/back-nav";
import { ArrowLeft, ExternalLink, ListChecks, Loader2, Package, Printer, RefreshCw, Shirt } from "lucide-react";
import { groupPickList, sortPickList, STORAGE_DEFAULTS, UNASSIGNED, type StorageSettings } from "@/lib/storage-locations";
import { delistReminder, type Platform } from "@/lib/crosslist";
import Toast from "@/components/Toast";
import LoadFailed from "@/components/LoadFailed";
import { apiFetch } from "@/lib/api";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { usePullToRefresh } from "@/components/usePullToRefresh";
import { ebayOrderUrl, signedInAsNote } from "@/lib/ebay-links";
import { useEbayUsername } from "@/lib/use-ebay-username";

const SHIP_CACHE_KEY = "ship:items";

interface ShipItem {
  listingId: string;
  transactionId: string;
  /** eBay order number (Trading OrderID/ExtendedOrderID), when eBay sent one. */
  orderId?: string | null;
  title: string;
  price: number;
  qty: number;
  total: number;
  paidAt: string;
  address: {
    name: string;
    street1: string;
    street2: string;
    city: string;
    state: string;
    zip: string;
  } | null;
  thumbnail: string | null;
  /** From the item's draft + Settings → Storage & pick list; null = none. */
  location?: string | null;
  sku?: string | null;
  /** Also listed on these sites (Phase 3). */
  crosslistedOn?: string[];
}

function daysSince(dateStr: string): number {
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
}

function formatAddress(addr: ShipItem["address"]): string {
  if (!addr) return "";
  const parts = [addr.city, addr.state, addr.zip].filter(Boolean);
  return parts.join(", ");
}

export default function ShipPage() {
  const router = useRouter();
  // Instant repaint from this tab's last load, refreshed in the background.
  const [items, setItems] = useState<ShipItem[]>(() => getPageCache<ShipItem[]>(SHIP_CACHE_KEY) ?? []);
  const [loading, setLoading] = useState(() => getPageCache<ShipItem[]>(SHIP_CACHE_KEY) === undefined);
  const [error, setError] = useState<string | null>(null);
  const ebayNote = signedInAsNote(useEbayUsername());
  // Load failed (not an empty list): keeps a Retry card up after the toast closes.
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  // True during EVERY check with eBay (cached rows can show meanwhile, but
  // the list always reconciles with eBay on open / refresh / pull-down).
  const [checking, setChecking] = useState(true);
  const [needsConnect, setNeedsConnect] = useState(false);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  // Pick list: by storage location then SKU (or SKU only when storage is
  // off -- the default), with a printable view.
  const [pickMode, setPickMode] = useState(false);
  const [storage, setStorage] = useState<Pick<StorageSettings, "enabled" | "mode">>(STORAGE_DEFAULTS);
  const storageFull: StorageSettings = { ...STORAGE_DEFAULTS, ...storage };
  const byLocation = storage.enabled && storage.mode !== "sku_only";

  useEffect(() => { load(); }, []);

  async function load() {
    setChecking(true);
    if (getPageCache<ShipItem[]>(SHIP_CACHE_KEY) === undefined) setLoading(true);
    setError(null);
    setLoadFailed(null);
    setNeedsConnect(false);
    setNeedsReconnect(false);
    try {
      const data = await apiFetch<{ items?: ShipItem[]; error?: string; connect?: boolean; reconnect?: boolean; storage?: Pick<StorageSettings, "enabled" | "mode"> }>("/api/ebay/ship");
      if (data.storage) setStorage(data.storage);
      if (data.error) {
        setError(data.error);
        setLoadFailed(data.error);
        setNeedsConnect(!!data.connect);
        setNeedsReconnect(!!data.reconnect);
        // A passing eBay error keeps the orders already on screen (the error
        // shows over them). Only a disconnect clears them: nothing is current.
        if (data.connect || data.reconnect) setItems([]);
        return;
      }
      setItems(data.items ?? []);
      setPageCache(SHIP_CACHE_KEY, data.items ?? []);
    } catch (err) {
      setError((err as Error)?.message || "Failed to load shipments");
      setLoadFailed((err as Error)?.message || "Failed to load shipments");
    } finally {
      setLoading(false);
      setChecking(false);
    }
  }
  const pull = usePullToRefresh(load);

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-10 overflow-hidden" style={{ viewTransitionName: "ship-panel" }}>
      <div
        className="bloom d1 stagger"
        style={{ width: 240, height: 240, top: -70, left: -60, background: "var(--glow-danger)" }}
      />
      <div
        className="bloom d1 stagger"
        style={{ width: 200, height: 200, top: 10, right: -70, background: "var(--glow-primary)" }}
      />

      {pull > 0 && (
        <div className="flex justify-center -mt-2 mb-2" aria-hidden>
          <RefreshCw className="w-5 h-5" style={{ color: "var(--accent)", opacity: pull, transform: `rotate(${pull * 270}deg)` }} />
        </div>
      )}
      <div className="flex items-center gap-3 mb-6">
        <Link
          href="/dashboard"
          onClick={(e) => { e.preventDefault(); goBack(router); }}
          aria-label="Back"
          className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none lg:hidden"
          style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="flex-1">
          <h1 className="text-xl font-medium">To ship</h1>
          {checking && !loading ? (
            <p className="text-xs text-[var(--text-secondary)]">Checking with eBay…</p>
          ) : !loading && !error && !loadFailed && (
            <p className="text-xs text-[var(--text-secondary)]">
              {items.length === 0
                ? "All caught up"
                : `${items.length} item${items.length !== 1 ? "s" : ""} awaiting shipment`}
            </p>
          )}
        </div>
        <button
          onClick={() => void load()}
          disabled={checking}
          aria-label="Check with eBay"
          title="Refresh — check with eBay"
          className="p-2 rounded-lg hover:bg-[var(--bg-page)] transition-colors"
        >
          {checking
            ? <Loader2 className="w-4 h-4 animate-spin text-[var(--text-secondary)]" />
            : <RefreshCw className="w-4 h-4 text-[var(--text-secondary)]" />
          }
        </button>
      </div>

      {!loading && items.length > 0 && (
        <div className="flex items-center gap-2 mb-3 print:hidden">
          <button
            type="button"
            onClick={() => setPickMode((v) => !v)}
            aria-pressed={pickMode}
            className="btn text-xs py-1.5 px-2.5"
          >
            <ListChecks className="w-3.5 h-3.5" /> {pickMode ? "Normal view" : byLocation ? "Pick list (by location)" : "Pick list (by SKU)"}
          </button>
          {pickMode && (
            <button type="button" onClick={() => window.print()} className="btn text-xs py-1.5 px-2.5">
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
          )}
        </div>
      )}

      {!loading && pickMode && items.length > 0 && (
        <div className="card p-3 mb-4" data-testid="pick-list">
          <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
            {byLocation
              ? (storage.mode === "sku_boxes" ? "Grab them in this order: by box, then SKU. Items whose SKU isn't in a box are under Unassigned." : "Grab them in this order: by location, then SKU. Items without a location are last.")
              : "Grab them in SKU order."}
          </p>
          {groupPickList(items.map((it, i) => ({ ...it, key: `${it.listingId}-${it.transactionId}-${i}`, location: it.location ?? null, sku: it.sku ?? null, title: it.title ?? "" })), storageFull).map((g) => (
            <div key={g.location ?? "all"} className="mb-2">
              {byLocation && <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-tertiary)" }}>{g.location === UNASSIGNED ? (storage.mode === "sku_boxes" ? "Unassigned" : "No location") : g.location}</p>}
              <ul className="text-sm">
                {g.rows.map((r) => (
                  <li key={r.key} className="flex items-center gap-2 py-1 border-b border-[var(--glass-line)] last:border-0">
                    <span aria-hidden>☐</span>
                    <span className="flex-1 min-w-0 truncate">{r.title || "Unknown item"}{r.qty > 1 ? ` ×${r.qty}` : ""}</span>
                    {r.sku && <span className="text-[11px] font-mono" style={{ color: "var(--text-secondary)" }}>{r.sku}</span>}
                    <span className="text-[11px] print:hidden" style={{ color: "var(--text-tertiary)" }}>{r.address?.name ?? ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <Toast
        type="error"
        message={
          error ? (
            <>
              {error}
              {needsConnect && (
                <a href="/api/ebay/connect" className="underline ml-2 font-medium">Connect eBay →</a>
              )}
              {needsReconnect && (
                <a href="/api/ebay/connect" className="underline ml-2 font-medium">Reconnect eBay →</a>
              )}
            </>
          ) : null
        }
        onClose={() => setError(null)}
      />

      {loadFailed && !loading && items.length === 0 && <LoadFailed what="shipments" message={loadFailed} onRetry={() => void load()} />}

      {loading && <ListSkeleton label="Loading shipments…" />}

      {!loading && !error && !loadFailed && items.length === 0 && (
        <div className="card p-10 text-center">
          <Package className="w-8 h-8 mx-auto mb-3 text-[var(--text-tertiary)]" />
          <p className="text-sm font-medium mb-1">All caught up!</p>
          <p className="text-xs text-[var(--text-secondary)]">No items awaiting shipment.</p>
        </div>
      )}

      {!loading && items.length > 0 && ebayNote && (
        <p className="text-[11px] mb-2" style={{ color: "var(--text-tertiary)" }} data-testid="ebay-signed-in-note">
          Print label: {ebayNote}.
        </p>
      )}

      {!loading && items.length > 0 && (
        <div className="flex flex-col gap-2 lg:grid lg:grid-cols-2 xl:grid-cols-3 lg:gap-3 lg:items-start">
          {(pickMode ? sortPickList(items.map((it, i) => ({ ...it, key: String(i), location: it.location ?? null, sku: it.sku ?? null, title: it.title ?? "" })), storageFull) : items).map((item, i) => {
            const days = daysSince(item.paidAt);
            const orderUrl = ebayOrderUrl(item);
            const isUrgent = days >= 3;

            return (
              <div key={i} className={`card stagger p-3 flex items-start gap-3 ${i < 6 ? `d${i + 1}` : ""}`}>
                {item.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.thumbnail}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    className="w-12 h-12 rounded-md object-cover flex-shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-md bg-[var(--bg-page)] flex items-center justify-center flex-shrink-0">
                    <Shirt className="w-5 h-5 text-[var(--text-secondary)]" />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{item.title || "Unknown item"}</p>
                  {delistReminder(item.crosslistedOn as Platform[] | undefined) && (
                    <p className="text-[11px] mt-0.5 font-medium" style={{ color: "var(--danger)" }} data-testid="delist-reminder">{delistReminder(item.crosslistedOn as Platform[] | undefined)}</p>
                  )}
                  {(item.location || item.sku) && (
                    <p className="text-[11px] mt-0.5 flex gap-2 flex-wrap" style={{ color: "var(--text-secondary)" }} data-testid="ship-location">
                      {item.sku && <span className="font-mono">SKU {item.sku}</span>}
                      {item.location && (
                        <span className="font-semibold px-1.5 rounded" style={{ background: "var(--accent-tint)", color: "var(--accent-soft)" }}>
                          {item.sku ? "→ " : ""}{item.location}
                        </span>
                      )}
                    </p>
                  )}

                  {item.address && (
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate lg:whitespace-normal">
                      {item.address.name ? `${item.address.name} · ` : ""}
                      {formatAddress(item.address)}
                    </p>
                  )}

                  <div className="flex items-center gap-2 mt-1">
                    <span
                      className="text-[11px] font-medium px-1.5 py-0.5 rounded-full"
                      style={{
                        background: isUrgent
                          ? "color-mix(in srgb, var(--danger) 16%, var(--bg-surface))"
                          : "color-mix(in srgb, var(--success) 16%, var(--bg-surface))",
                        color: isUrgent ? "var(--danger)" : "var(--success)",
                      }}
                    >
                      {days === 0 ? "Paid today" : days === 1 ? "Paid yesterday" : `Paid ${days}d ago`}
                    </span>
                    <span className="text-xs text-[var(--text-secondary)]">${item.total.toFixed(2)}</span>
                  </div>
                </div>

                {orderUrl && <a
                  href={orderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`Print the shipping label for ${item.title || "this order"} on eBay (opens in a new tab)`}
                  title="Opens this order in eBay Seller Hub — tap “Purchase shipping label” there"
                  className="flex items-center gap-1 min-h-[44px] px-3 text-xs font-semibold text-[var(--accent-soft)] bg-[var(--accent-tint)] flex-shrink-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                >
                  Print label
                  <ExternalLink className="w-3 h-3" />
                </a>}
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
