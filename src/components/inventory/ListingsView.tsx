"use client";

import CurrencyInput from "@/components/CurrencyInput";
import { Z } from "@/lib/z-layers";
import SwipeRow from "@/components/SwipeRow";
import DataTable from "@/components/DataTable";
import Lightbox from "@/components/Lightbox";
import type { RowAction } from "@/components/RowMenu";
import { useIsDesktop } from "@/lib/use-is-desktop";
import PriceSheet from "@/components/PriceSheet";
import { getPublishQueue } from "@/lib/publish-queue";
import type { CutRow } from "@/lib/price-cut";
import { ListSkeleton } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { loadSnapshot, saveSnapshot } from "@/lib/persisted-snapshot";
import Link from "next/link";
import { ArrowLeft, Loader2, ExternalLink, Shirt, Trash2, Pencil, Search, X, ChevronRight, Check, Tag, RotateCcw, MessageCircle, RefreshCw, TrendingDown } from "lucide-react";
import Toast from "@/components/Toast";
import { apiFetch } from "@/lib/api";
import { useCountUp } from "@/lib/use-count-up";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { STALE_DAYS_THRESHOLD, isStale } from "@/lib/stale-listings";
import { useInventoryEmbed } from "@/components/inventory/InventoryEmbed";
import { onEbayChanged } from "@/lib/ebay-sync-client";
import { ebayItemUrl, ebayReviseUrl, signedInAsNote } from "@/lib/ebay-links";
import { useEbayUsername } from "@/lib/use-ebay-username";
import RefreshListingsBulk from "@/components/RefreshListingsBulk";

// See src/lib/page-cache.ts — shows the last merged Supabase+eBay listing
// set instantly on revisit while both phases below quietly refresh it.
const STORE_CACHE_KEY = "store:listings";

type SortKey = "newest" | "oldest" | "price-asc" | "price-desc";

function timeAgo(dateStr: string | null): string {
  if (!dateStr) return "";
  const d = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 7) return `${d}d ago`;
  if (d < 30) return `${Math.floor(d / 7)}w ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

interface StoreListing {
  listingId: string;
  title: string;
  price: number | null;
  thumbnail: string | null;
  sku: string | null;
  startTime: string | null;
  endTime: string | null;
  status: "active" | "ended";
  draftId?: string | null;
  /** Brought in from eBay automatically / by hand (migration 049). */
  importedAt?: string | null;
  costBasis?: number | null;
  watchCount?: number | null;
}

export default function ListingsView() {
  const embed = useInventoryEmbed();
  const [listings, setListings] = useState<StoreListing[]>(() => getPageCache<StoreListing[]>(STORE_CACHE_KEY) ?? []);
  const [loading, setLoading] = useState(() => getPageCache<StoreListing[]>(STORE_CACHE_KEY) === undefined);
  const [error, setError] = useState<string | null>(null);
  // "Opens eBay — make sure you're signed in as <username>" under Edit on eBay.
  const ebayNote = signedInAsNote(useEbayUsername());
  const [needsConnect, setNeedsConnect] = useState(false);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  const [relisting, setRelisting] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<"active" | "ended">(embed?.listingsTab ?? "active");
  // Inside Inventory the status filter (Live / Ended) picks the list; the
  // page remounts this view per filter and the listings repaint from cache.
  const [staleOnly, setStaleOnly] = useState(false);
  // ?filter=imported[&since=ISO]: "N new listings from eBay imported" -> just those.
  const [importedSince, setImportedSince] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>("newest");
  const [search, setSearch] = useState("");
  const [editingPrice, setEditingPrice] = useState<Map<string, string>>(new Map());
  const [savingPrice, setSavingPrice] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkSuccessMsg, setBulkSuccessMsg] = useState("");
  // Desktop (lg+): a dense table with checkboxes, hover actions and a
  // right-click / "⋯" menu replaces the swipe cards; selection is always on.
  const isDesktop = useIsDesktop();
  const [viewerSrc, setViewerSrc] = useState<string | null>(null);

  async function loadAll(fresh = false) {
    // No setLoading(true) here: the initial state above already reflects
    // whether we had a cached, previously-merged list to show. loadAll()
    // only ever runs once (on mount, via the useEffect below) — so
    // there's no later re-run that would need this to flip back on.
    setError(null);

    // Fire both independent requests together — Listflow's own DB
    // (Supabase, usually fast) and eBay's live listing set (Trading API,
    // paginated, usually slower for a store of any real size). Neither is
    // painted on its own: see the comment above this function for why.
    const supabasePromise = apiFetch<{ listings?: Array<{ listingId: string; title: string; price: string | null; thumbnail: string | null; sku: string | null; startTime: string | null; draftId: string; importedAt?: string | null }> }>("/api/ebay/inventory");
    // /api/ebay/store's real response never had a `total` field (it's
    // `activeTotal` + `unsoldTotal`, added when the route started
    // returning ended/unsold listings too) -- the old `data.total` read
    // below was always undefined, which silently defeated the
    // "only trust this as complete" safety check it was guarding.
    const ebayPromise = apiFetch<{ listings?: StoreListing[]; activeTotal?: number; unsoldTotal?: number; error?: string; connect?: boolean; reconnect?: boolean }>(fresh ? "/api/ebay/store?fresh=1" : "/api/ebay/store");

    let supabaseItems: StoreListing[] = [];
    let supabaseListingIds = new Set<string>();
    try {
      const data = await supabasePromise;
      supabaseItems = (data.listings ?? []).map((l) => ({
        listingId: l.listingId,
        title: l.title,
        price: l.price != null ? parseFloat(l.price) : null,
        thumbnail: l.thumbnail,
        sku: l.sku,
        startTime: l.startTime,
        endTime: null,
        status: "active" as const,
        draftId: l.draftId,
        importedAt: l.importedAt ?? null,
      }));
      supabaseListingIds = new Set(supabaseItems.map((i) => i.listingId));
    } catch {
      // non-fatal — eBay load below may still work, and we fall back to
      // an empty Supabase set rather than blocking on it.
    }

    try {
      const data = await ebayPromise;
      if (data.error) {
        setNeedsConnect(!!data.connect);
        setNeedsReconnect(!!data.reconnect);
        throw new Error(data.error || "Failed to load store");
      }
      // Already both active AND ended/unsold listings, each carrying a
      // real `status`/`endTime` (see toListing() in ebay-listings.ts).
      const ebayListings: StoreListing[] = data.listings ?? [];
      // The route paginates every page of both lists up to its own safety
      // cap, so ebayListings.length should always reach activeTotal +
      // unsoldTotal. This check is a defensive fallback for the rare case
      // that cap was hit -- when the fetch might be incomplete, "missing
      // from eBay's set" can't safely be read as "sold", so nothing
      // Supabase already knew about gets dropped.
      const expectedTotal = (data.activeTotal ?? 0) + (data.unsoldTotal ?? 0);
      const complete = ebayListings.length >= expectedTotal;
      const ebayById = new Map(ebayListings.map((l) => [l.listingId, l]));
      const ebayItems: StoreListing[] = ebayListings
        .filter((l) => !supabaseListingIds.has(l.listingId))
        .map((l) => ({ ...l, draftId: null }));
      // Supabase-tracked items: eBay is the source of truth for anything
      // it still knows about (active or ended) -- take its live
      // price/status/endTime, keeping only the local draftId link. A
      // Supabase item eBay has no record of at all is presumed sold once
      // the fetch above is trusted as complete; otherwise it's kept as-is
      // rather than guessed at.
      const reconciledSupabaseItems = supabaseItems
        .map((l) => {
          const match = ebayById.get(l.listingId);
          return match ? { ...match, draftId: l.draftId, importedAt: l.importedAt ?? null } : l;
        })
        .filter((l) => ebayById.has(l.listingId) || !complete);
      const merged = [...reconciledSupabaseItems, ...ebayItems];
      setListings(merged);
    } catch (err) {
      // eBay failed — fall back to whatever Supabase had rather than an
      // empty screen, and only surface an error if that was empty too.
      setListings(supabaseItems);
      if (supabaseItems.length === 0) setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadAll(); }, []);
  // Background eBay sync saw sold / ended / edited items: refresh quietly.
  useEffect(() => onEbayChanged(() => { void loadAll(true); }), []);
  // Deep link from the Dashboard's "Needs attention": /store?filter=stale
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("filter") !== "imported") return;
    const since = params.get("since");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once on arrival
    setTab("active");
    setImportedSince(since && Number.isFinite(Date.parse(since)) ? since : "1970-01-01T00:00:00Z");
  }, []);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("filter") !== "stale") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once on arrival
    setTab("active");
    setStaleOnly(true);
  }, []);
  // Keeps the cache in sync with every change to `listings` — both load
  // phases below, plus delist/price-update mutations further down — without
  // needing a separate cache write at each individual call site.
  useEffect(() => { setPageCache(STORE_CACHE_KEY, listings); }, [listings]);
  // Instant open: show the last list saved on this device (up to 3 days
  // old) while the live load runs; save the list after each real load.
  useLayoutEffect(() => {
    if (getPageCache<StoreListing[]>(STORE_CACHE_KEY) !== undefined) return;
    const snap = loadSnapshot<StoreListing[]>("store", 3 * 86_400_000);
    if (!snap || !Array.isArray(snap.value) || snap.value.length === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restores the device's saved copy before first paint (localStorage can't be read during server rendering)
    setListings(snap.value);
    setLoading(false);
  }, []);
  useEffect(() => {
    if (!loading && listings.length > 0) saveSnapshot("store", listings, null);
  }, [listings, loading]);

  async function handleDelist(listing: StoreListing) {
    if (!(await confirmAction({ title: "End this listing?", message: `"${listing.title}" will be removed from eBay.`, confirmLabel: "End listing", destructive: true }))) return;
    setDeleting((prev) => new Set(prev).add(listing.listingId));
    try {
      const body = listing.draftId
        ? { draftId: listing.draftId }
        : { listingId: listing.listingId };
      const data = await apiFetch<{ error?: string }>("/api/ebay/delist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (data.error) {
        setError(data.error ?? "Failed to delist");
      } else {
        setListings((prev) => prev.filter((l) => l.listingId !== listing.listingId));
        window.dispatchEvent(new Event("listflow:counts-changed"));
      }
    } catch {
      setError("Network error");
    } finally {
      setDeleting((prev) => { const next = new Set(prev); next.delete(listing.listingId); return next; });
    }
  }

  // Trading API's RelistFixedPriceItem (see relistItemByListingId in
  // ebay-inventory.ts for why the FixedPriceItem variant, not the plain
  // RelistItem), same one-Item-ID call pattern as EndItem above -- eBay
  // assigns a new ItemID to the relisted item by default, so the row swaps
  // to it rather than staying under the old (still-ended) one. Like every
  // other irreversible eBay action here, confirmed first.
  async function handleRelist(listing: StoreListing) {
    if (!(await confirmAction({ title: "Relist on eBay?", message: `Creates a new active listing for "${listing.title}" from the ended one.`, confirmLabel: "Relist" }))) return;
    setRelisting((prev) => new Set(prev).add(listing.listingId));
    try {
      const data = await apiFetch<{ error?: string; newListingId?: string }>("/api/ebay/relist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId: listing.listingId }),
      });
      if (data.error) {
        setError(data.error);
        return;
      }
      setListings((prev) => prev.map((l) =>
        l.listingId === listing.listingId
          ? { ...l, listingId: data.newListingId ?? l.listingId, status: "active" as const, endTime: null, startTime: new Date().toISOString() }
          : l
      ));
      setBulkSuccessMsg("Relisted — now active again");
      setTimeout(() => setBulkSuccessMsg(""), 3000);
      window.dispatchEvent(new Event("listflow:counts-changed"));
    } catch {
      setError("Network error");
    } finally {
      setRelisting((prev) => { const next = new Set(prev); next.delete(listing.listingId); return next; });
    }
  }

  // Price sheet (swipe "Price" on one listing, or "Lower prices" on a
  // selection). Changes run in the background queue, 2 at a time with a
  // short pause between calls to stay well inside eBay's rate limits.
  const [priceFor, setPriceFor] = useState<StoreListing[] | null>(null);
  const [offerEligible, setOfferEligible] = useState<Set<string>>(new Set());
  const [offerAvailable, setOfferAvailable] = useState(true);
  useEffect(() => {
    if (tab !== "active") return;
    fetch("/api/ebay/offers/watchers").then((r) => r.json()).then((d: { eligible?: string[]; available?: boolean }) => {
      setOfferEligible(new Set(d.eligible ?? []));
      setOfferAvailable(d.available !== false);
    }).catch(() => setOfferAvailable(false));
  }, [tab]);

  function applyPriceCut(rows: CutRow[]) {
    const queue = getPublishQueue();
    const byId = new Map(listings.map((l) => [l.listingId, l]));
    for (const r of rows) {
      const l = byId.get(r.id);
      if (!l || r.to == null) continue;
      const to = r.to;
      queue.enqueueTask({
        id: `price:${r.id}`,
        title: l.title,
        thumbnail: l.thumbnail,
        kind: "price",
        note: `${formatMoney(r.from as number)} → ${formatMoney(to)}`,
        run: async () => {
          await new Promise((res) => setTimeout(res, 350));
          const res = await fetch("/api/ebay/update-price", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ listingId: l.listingId, price: to.toFixed(2), draftId: l.draftId }),
          });
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          if (!res.ok || data.error) return { error: data.error ?? `eBay didn't accept the price (HTTP ${res.status}).` };
          setListings((prev) => prev.map((x) => (x.listingId === l.listingId ? { ...x, price: to } : x)));
          return { success: true };
        },
      });
    }
    setSelected(new Set());
    setSelectMode(false);
  }

  async function sendWatcherOffer(l: StoreListing, discount: number): Promise<string | null> {
    try {
      const res = await fetch("/api/ebay/offers/watchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId: l.listingId, discountPercentage: discount }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string; sent?: number };
      if (!data.success) return data.error ?? "eBay didn't send the offer.";
      return null;
    } catch {
      return "Couldn't reach eBay — try again.";
    }
  }

  async function handleUpdatePrice(listing: StoreListing) {
    const newPrice = editingPrice.get(listing.listingId);
    if (!newPrice) return;
    setSavingPrice((prev) => new Set(prev).add(listing.listingId));
    try {
      const data = await apiFetch<{ error?: string }>("/api/ebay/update-price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId: listing.listingId, price: newPrice, draftId: listing.draftId }),
      });
      if (data.error) throw new Error(data.error);
      setListings((prev) => prev.map((l) =>
        l.listingId === listing.listingId ? { ...l, price: parseFloat(newPrice) } : l
      ));
      setEditingPrice((prev) => { const next = new Map(prev); next.delete(listing.listingId); return next; });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingPrice((prev) => { const next = new Set(prev); next.delete(listing.listingId); return next; });
    }
  }

  const q = search.trim().toLowerCase();

  const activeCount = useMemo(() => listings.filter((l) => l.status !== "ended").length, [listings]);
  const endedCount = useMemo(() => listings.filter((l) => l.status === "ended").length, [listings]);
  const tabListings = useMemo(
    () => listings.filter((l) => (tab === "active" ? l.status !== "ended" : l.status === "ended")),
    [listings, tab]
  );

  const staleCount = useMemo(
    () => tabListings.filter((l) => {
      return isStale(l.startTime);
    }).length,
    [tabListings]
  );

  // Was recomputed from scratch on every render (every keystroke in search,
  // every price edit, every select-mode toggle) even though listings/search/
  // sort are the only things that actually change the result — worth
  // skipping for a store that can hold hundreds of listings.
  const filtered = useMemo(() => {
    const byStale = staleOnly
      ? tabListings.filter((l) => {
          return isStale(l.startTime);
        })
      : tabListings;
    const base = importedSince ? byStale.filter((l) => !!l.importedAt && l.importedAt >= importedSince) : byStale;
    if (!q) return base;
    return base.filter((l) => {
      const sku = (l.sku ?? "").toLowerCase();
      if (q.length === 1) return sku === q;
      if (sku && (sku === q || sku.startsWith(q))) return true;
      const qWords = q.split(/\s+/);
      const titleWords = l.title.toLowerCase().split(/[\s\-\/,.()&]+/);
      return qWords.every((qw) => titleWords.some((tw) => tw.startsWith(qw)));
    });
  }, [tabListings, q, staleOnly, importedSince]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      if (sort === "newest" || sort === "oldest") {
        const ta = a.startTime ? new Date(a.startTime).getTime() : 0;
        const tb = b.startTime ? new Date(b.startTime).getTime() : 0;
        return sort === "newest" ? tb - ta : ta - tb;
      }
      const pa = a.price ?? 0;
      const pb = b.price ?? 0;
      return sort === "price-asc" ? pa - pb : pb - pa;
    });
  }, [filtered, sort]);

  // Extra bottom clearance while the bulk-price bar is floating above
  // BottomNav (bottom-20, plus its own card height) — pb-24 alone isn't
  // enough room and the last listing row ends up hidden behind it.
  const bulkBarActive = (selectMode || isDesktop) && selected.size > 0;

  // Desktop row actions: the same things the phone card offers (swipe
  // "Price"/"Relist", plus the card's footer links), as hover buttons and
  // the "⋯" / right-click menu.
  function listingQuickActions(l: StoreListing): RowAction[] {
    return l.status === "ended"
      ? [{ label: relisting.has(l.listingId) ? "Relisting…" : "Relist", tone: "accent", icon: <RotateCcw className="w-3.5 h-3.5" />, disabled: relisting.has(l.listingId), onAction: () => void handleRelist(l) }]
      : [{ label: "Price", tone: "accent", icon: <TrendingDown className="w-3.5 h-3.5" />, onAction: () => setPriceFor([l]) }];
  }
  function listingMenuActions(l: StoreListing): RowAction[] {
    // eBay links are hidden when the item number is missing/malformed
    // (src/lib/ebay-links.ts) instead of opening eBay's 404.
    const viewUrl = ebayItemUrl(l.listingId);
    const editUrl = ebayReviseUrl(l.listingId);
    const view: RowAction[] = viewUrl ? [{ label: "View on eBay", icon: <ExternalLink className="w-3.5 h-3.5" />, href: viewUrl, external: true }] : [];
    if (l.status === "ended") {
      return [{ label: "Relist", tone: "accent", icon: <RotateCcw className="w-3.5 h-3.5" />, disabled: relisting.has(l.listingId), onAction: () => void handleRelist(l) }, ...view];
    }
    return [
      { label: "Change price…", tone: "accent", icon: <TrendingDown className="w-3.5 h-3.5" />, onAction: () => setPriceFor([l]) },
      { label: "Edit in Listflow", icon: <ChevronRight className="w-3.5 h-3.5" />, href: l.draftId ? `/drafts/${l.draftId}` : `/store/edit/${l.listingId}` } as RowAction,
      ...(editUrl ? [{ label: "Edit on eBay", icon: <Pencil className="w-3.5 h-3.5" />, href: editUrl, external: true, hint: ebayNote ?? undefined } as RowAction] : []),
      ...view,
      { label: "End listing", tone: "danger", icon: <Trash2 className="w-3.5 h-3.5" />, disabled: deleting.has(l.listingId), onAction: () => void handleDelist(l) },
    ];
  }
  // Header count = the tab you're looking at (Active 1,170 / Ended …), so
  // it always matches the tab label instead of active + ended combined.
  const displayCount = useCountUp(tab === "active" ? activeCount : endedCount);

  return (
    <main
      className={`relative min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 overflow-hidden ${bulkBarActive ? "pb-40" : "pb-8"}`}
      style={{ viewTransitionName: "store-panel" }}
    >
      <div
        className="bloom d1 stagger"
        style={{ width: 240, height: 240, top: -70, left: -60, background: "var(--glow-primary)" }}
      />
      <div
        className="bloom d1 stagger"
        style={{ width: 200, height: 200, top: 10, right: -70, background: "var(--glow-secondary)" }}
      />

      {embed?.header}
      <div className="flex items-center gap-3 mb-4">
        {!embed && (
        <Link
          href="/dashboard"
          aria-label="Back to Home"
          className="w-[34px] h-[34px] rounded-[11px] flex items-center justify-center flex-none lg:hidden"
          style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        )}
        <div className="flex-1 min-w-0">
          {embed ? (
            <p className="text-sm text-[var(--text-secondary)]">
              {loading ? "Loading from eBay…" : `${Math.round(displayCount ?? 0).toLocaleString("en-US")} ${tab === "active" ? "live on eBay" : "ended without selling (recent)"}`}
            </p>
          ) : (<>
          <h1 className="text-xl font-medium">
            {loading ? "Listings" : `Listings (${Math.round(displayCount ?? 0).toLocaleString("en-US")} ${tab === "active" ? "active" : "ended"})`}
          </h1>
          {!loading && !error && (
            <p className="text-xs text-[var(--text-secondary)]">
              {tab === "active" ? "All active eBay listings" : "Recently ended, unsold listings"}
              {" · "}
              <Link href="/inventory?status=scheduled" className="underline" style={{ color: "var(--accent)" }}>Scheduled</Link>
            </p>
          )}
          </>)}
        </div>
        {!loading && listings.length > 0 && tab === "active" && (
          selectMode ? (
            <button onClick={() => { setSelectMode(false); setSelected(new Set()); }} className="text-sm text-[var(--text-secondary)] lg:hidden">Cancel</button>
          ) : (
            <button onClick={() => setSelectMode(true)} className="text-sm lg:hidden" style={{ color: "var(--accent)" }}>Select</button>
          )
        )}
      </div>

      {!loading && !error && tab === "active" && (
        <div className="flex justify-end mb-2">
          <RefreshListingsBulk />
        </div>
      )}

      <div className="lg:grid lg:grid-cols-2 lg:gap-3">
      {!loading && !error && (
        <Link
          href="/offers"
          className="tap card p-3 flex items-center gap-3 mb-4"
        >
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
            style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--bg-surface))", color: "var(--accent)" }}
          >
            <Tag className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">Pending offers</p>
            <p className="text-xs text-[var(--text-secondary)]">Review and respond to Best Offers</p>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-tertiary)] flex-shrink-0" />
        </Link>
      )}

      {!loading && !error && (
        <Link
          href="/messages"
          className="tap card p-3 flex items-center gap-3 mb-4"
        >
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
            style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--bg-surface))", color: "var(--accent)" }}
          >
            <MessageCircle className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">Buyer questions</p>
            <p className="text-xs text-[var(--text-secondary)]">Reply to questions from buyers</p>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-tertiary)] flex-shrink-0" />
        </Link>
      )}
      </div>

      {!embed && !loading && !error && listings.length > 0 && (
        <div className="flex gap-1 p-1 rounded-xl mb-4 lg:max-w-sm" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <button
            onClick={() => { setTab("active"); setSelectMode(false); setSelected(new Set()); setStaleOnly(false); }}
            className="flex-1 text-sm py-1.5 rounded-lg transition-colors"
            style={tab === "active" ? { background: "var(--bg-surface)", color: "var(--text-primary)", fontWeight: 500 } : { color: "var(--text-secondary)" }}
          >
            Active ({activeCount})
          </button>
          <button
            onClick={() => { setTab("ended"); setSelectMode(false); setSelected(new Set()); setStaleOnly(false); }}
            className="flex-1 text-sm py-1.5 rounded-lg transition-colors"
            style={tab === "ended" ? { background: "var(--bg-surface)", color: "var(--text-primary)", fontWeight: 500 } : { color: "var(--text-secondary)" }}
          >
            Ended ({endedCount})
          </button>
        </div>
      )}

      {!loading && listings.length > 0 && (
        <div className="flex flex-col gap-2 mb-4">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0 lg:max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-tertiary)] pointer-events-none" />
              <input
                type="search"
                placeholder="Search by title..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full text-sm rounded-xl border pl-9 pr-9 py-2 text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                style={{ background: "var(--glass)", borderColor: "var(--glass-line)", backdropFilter: "blur(10px)" }}
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="tap absolute right-3 top-1/2 -translate-y-1/2"
                >
                  <X className="w-4 h-4 text-[var(--text-tertiary)]" />
                </button>
              )}
            </div>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label="Sort" className="shrink-0 w-[124px] text-sm rounded-xl border pl-2 pr-1 py-2 text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              style={{ background: "var(--glass)", borderColor: "var(--glass-line)", backdropFilter: "blur(10px)" }}
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="price-asc">Price: low</option>
              <option value="price-desc">Price: high</option>
            </select>
          </div>
          {importedSince && (
            <button
              type="button"
              onClick={() => setImportedSince(null)}
              className="self-start text-xs font-medium px-3 py-1.5 rounded-full"
              style={{ background: "var(--accent-tint)", color: "var(--text-primary)", border: "1px solid var(--glass-line)" }}
              aria-label="Show all listings"
            >
              Imported from eBay · {sorted.length.toLocaleString("en-US")} ✕
            </button>
          )}
          {tab === "active" && staleCount > 0 && (
            <button
              onClick={() => setStaleOnly((v) => !v)}
              className="self-start text-xs font-medium px-3 py-1.5 rounded-full transition-colors"
              style={
                staleOnly
                  ? { background: "var(--warning-bg)", color: "var(--danger)", border: "1px solid var(--warning-border)" }
                  : { background: "var(--glass)", color: "var(--text-secondary)", border: "1px solid var(--glass-line)" }
              }
            >
              {staleOnly ? "Showing stale only" : `${staleCount} stale (${STALE_DAYS_THRESHOLD}+ days, no sale)`}
            </button>
          )}
          {tab === "active" && staleOnly && sorted.length > 0 && (
            <button
              type="button"
              onClick={() => setPriceFor(sorted)}
              className="tap self-stretch lg:self-start lg:px-6 min-h-[48px] rounded-2xl text-sm font-semibold flex items-center justify-center gap-2"
              style={{ background: "var(--accent)", color: "white" }}
            >
              <TrendingDown className="w-4 h-4" /> Lower prices on all {sorted.length.toLocaleString("en-US")} stale
            </button>
          )}
          {q && (
            <p className="text-xs text-[var(--text-secondary)]">
              {sorted.length} result{sorted.length !== 1 ? "s" : ""} for &ldquo;{search.trim()}&rdquo;
            </p>
          )}
        </div>
      )}

      <Toast
        type="error"
        message={
          error ? (
            <>
              {error}
              {needsConnect && <a href="/api/ebay/connect" className="underline ml-2 font-medium">Connect eBay →</a>}
              {needsReconnect && <a href="/api/ebay/connect" className="underline ml-2 font-medium">Reconnect eBay →</a>}
            </>
          ) : null
        }
        onClose={() => setError(null)}
      />
      <Toast type="success" message={bulkSuccessMsg} onClose={() => setBulkSuccessMsg("")} />

      {loading && <ListSkeleton label="Loading your listings…" />}

      {!loading && !error && listings.length === 0 && (
        <div className="card p-8 text-center">
          <p className="text-sm text-[var(--text-secondary)]">No eBay listings found.</p>
        </div>
      )}

      {!loading && listings.length > 0 && tabListings.length === 0 && (
        <div className="card p-8 text-center">
          <p className="text-sm text-[var(--text-secondary)]">
            {tab === "active" ? "No active listings." : "No ended listings — anything unsold recently will show up here."}
          </p>
        </div>
      )}

      {!loading && tabListings.length > 0 && sorted.length === 0 && (
        <div className="card p-8 text-center">
          <p className="text-sm text-[var(--text-secondary)]">No listings match &ldquo;{search.trim()}&rdquo;.</p>
        </div>
      )}

      {selectMode && (
        <div className="flex items-center justify-between mb-3">
          <button
            onClick={() => {
              const allSelected = sorted.every((l) => selected.has(l.listingId));
              if (allSelected) {
                setSelected(new Set());
              } else {
                setSelected(new Set(sorted.map((l) => l.listingId)));
              }
            }}
            className="text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {sorted.every((l) => selected.has(l.listingId)) ? "Deselect all" : "Select all"}
          </button>
          {selected.size > 0 && (
            <p className="text-xs text-[var(--text-secondary)]">{selected.size} selected</p>
          )}
        </div>
      )}

      {!loading && sorted.length > 0 && isDesktop && (
        <DataTable
          caption={tab === "active" ? "Active listings" : "Ended listings"}
          rows={sorted}
          rowId={(l) => l.listingId}
          rowLabel={(l) => l.title}
          selected={selected}
          onSelectionChange={setSelected}
          onOpen={(l) => { if (l.status === "active") setPriceFor([l]); }}
          quickActions={(l) => listingQuickActions(l)}
          menuActions={(l) => listingMenuActions(l)}
          columns={[
            {
              id: "item",
              header: "Item",
              className: "w-full max-w-0",
              cell: (l) => (
                <div className="flex items-center gap-3 min-w-0">
                  {l.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={l.thumbnail} alt="" loading="lazy" decoding="async" data-no-row-click="" onClick={() => setViewerSrc(l.thumbnail)} className="w-10 h-10 rounded-md object-cover flex-none cursor-zoom-in" />
                  ) : (
                    <div className="w-10 h-10 rounded-md bg-[var(--bg-page)] flex items-center justify-center flex-none"><Shirt className="w-5 h-5 text-[var(--text-secondary)]" /></div>
                  )}
                  <span className="truncate font-medium" title={l.title}>{l.title}</span>
                  {l.status !== "ended" && isStale(l.startTime) && (
                    <span className="flex-none px-1.5 py-0.5 rounded-full text-[10px] font-semibold" style={{ background: "var(--warning-bg)", color: "var(--danger)", border: "1px solid var(--warning-border)" }}>Stale</span>
                  )}
                </div>
              ),
            },
            {
              id: "price",
              header: "Price",
              className: "text-right whitespace-nowrap",
              cell: (l) =>
                l.status === "ended" ? (
                  <span className="tabular-nums">{l.price != null ? formatMoney(l.price) : "—"}</span>
                ) : (
                  <button type="button" tabIndex={-1} onClick={() => setPriceFor([l])} title="Change price" className="tabular-nums font-semibold rounded-md px-1.5 py-0.5 hover:bg-[var(--accent-tint)] hover:text-[var(--accent)]">
                    {l.price != null ? formatMoney(l.price) : "Set price"}
                  </button>
                ),
            },
            { id: "sku", header: "SKU", className: "whitespace-nowrap tabular-nums text-[var(--text-secondary)]", cell: (l) => l.sku ?? "—" },
            {
              id: "age",
              header: tab === "active" ? "Listed" : "Ended",
              className: "whitespace-nowrap text-[var(--text-secondary)]",
              cell: (l) => (l.status === "ended" ? (l.endTime ? timeAgo(l.endTime) : "—") : l.startTime ? timeAgo(l.startTime) : "—"),
            },
            { id: "watchers", header: "Watchers", className: "text-right whitespace-nowrap tabular-nums", cell: (l) => (l.watchCount != null ? l.watchCount : "—") },
          ]}
        />
      )}

      {!loading && sorted.length > 0 && !isDesktop && (
        <div className="flex flex-col gap-2">
          {sorted.map((l, rowIndex) => (
            <SwipeRow
              key={l.listingId}
              actions={
                selectMode
                  ? []
                  : l.status === "ended"
                    ? [{ label: "Relist", tone: "accent" as const, icon: <RefreshCw className="w-4 h-4" />, onAction: () => void handleRelist(l) }]
                    : [
                        { label: l.price != null ? formatMoney(l.price) : "Price", tone: "accent" as const, icon: <TrendingDown className="w-4 h-4" />, onAction: () => setPriceFor([l]) },
                      ]
              }
            >
            <div
              className={`card stagger p-3 ${rowIndex < 6 ? `d${rowIndex + 1}` : ""} ${selectMode && selected.has(l.listingId) ? "ring-2 ring-[var(--accent)]" : ""}`}
              onClick={
                selectMode
                  ? () =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(l.listingId)) {
                          next.delete(l.listingId);
                        } else {
                          next.add(l.listingId);
                        }
                        return next;
                      })
                  : undefined
              }
              style={selectMode ? { cursor: "pointer" } : undefined}
            >
              <div className="flex items-center gap-3">
                {l.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={l.thumbnail}
                    alt={l.title}
                    loading="lazy"
                    decoding="async"
                    onClick={(e) => { if (!selectMode) { e.stopPropagation(); setViewerSrc(l.thumbnail); } }}
                    className="w-14 h-14 rounded-md object-cover flex-shrink-0 cursor-zoom-in"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-md bg-[var(--bg-page)] flex items-center justify-center flex-shrink-0">
                    <Shirt className="w-6 h-6 text-[var(--text-secondary)]" />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{l.title}</p>
                  {editingPrice.has(l.listingId) ? (
                    <div className="flex items-center gap-1 mt-1">
                      <CurrencyInput
                        size="sm"
                        className="w-24"
                        value={editingPrice.get(l.listingId) ?? ""}
                        onChange={(v) => setEditingPrice((prev) => new Map(prev).set(l.listingId, v))}
                        aria-label={`New price for ${l.title}`}
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleUpdatePrice(l);
                          if (e.key === "Escape") setEditingPrice((prev) => { const next = new Map(prev); next.delete(l.listingId); return next; });
                        }}
                      />
                      <button onClick={() => handleUpdatePrice(l)} disabled={savingPrice.has(l.listingId)} style={{ color: "var(--success)" }}>
                        {savingPrice.has(l.listingId) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      </button>
                      <button onClick={() => setEditingPrice((prev) => { const next = new Map(prev); next.delete(l.listingId); return next; })} className="text-[var(--text-tertiary)]">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <p
                      className={`text-xs text-[var(--text-secondary)] mt-0.5 ${l.status === "ended" ? "" : "cursor-pointer hover:text-[var(--accent)]"}`}
                      onClick={
                        l.status === "ended"
                          ? undefined
                          : () => setEditingPrice((prev) => new Map(prev).set(l.listingId, l.price != null ? l.price.toFixed(2) : ""))
                      }
                    >
                      {l.price != null ? formatMoney(l.price) : "Tap to set price"}
                      {l.sku ? ` · SKU: ${l.sku}` : ""}
                      {l.status === "ended"
                        ? (l.endTime ? ` · Ended ${timeAgo(l.endTime)}` : " · Ended")
                        : (l.startTime ? ` · Listed ${timeAgo(l.startTime)}` : "")}
                      {l.price == null && l.status !== "ended" && <span className="ml-1 opacity-40 text-[10px]">edit</span>}
                      {l.status !== "ended" && (() => {
                        return isStale(l.startTime) ? (
                          <span
                            className="inline-flex items-center ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold align-middle"
                            style={{ background: "var(--warning-bg)", color: "var(--danger)", border: "1px solid var(--warning-border)" }}
                          >
                            Stale
                          </span>
                        ) : null;
                      })()}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 mt-2 pt-2 border-t border-[var(--border)]">
                {l.status === "ended" ? (
                  <>
                    {ebayItemUrl(l.listingId) && (
                      <>
                        <a
                          href={ebayItemUrl(l.listingId)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="tap flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex-1 justify-center py-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          View
                        </a>
                        <div className="w-px h-4 bg-[var(--border)]" />
                      </>
                    )}
                    <button
                      onClick={() => handleRelist(l)}
                      disabled={relisting.has(l.listingId)}
                      className="tap flex items-center gap-1 text-xs flex-1 justify-center py-1 disabled:opacity-50"
                      style={{ color: "var(--accent)" }}
                    >
                      {relisting.has(l.listingId) ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      {relisting.has(l.listingId) ? "Relisting..." : "Relist"}
                    </button>
                  </>
                ) : (
                  <>
                    {ebayReviseUrl(l.listingId) && (
                      <>
                        <a
                          href={ebayReviseUrl(l.listingId)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={ebayNote ?? undefined}
                          className="tap flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex-1 justify-center py-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit on eBay
                        </a>
                        <div className="w-px h-4 bg-[var(--border)]" />
                      </>
                    )}
                    {ebayItemUrl(l.listingId) && (
                      <a
                        href={ebayItemUrl(l.listingId)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tap flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex-1 justify-center py-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        View
                      </a>
                    )}
                    {(
                      <>
                        {ebayItemUrl(l.listingId) && <div className="w-px h-4 bg-[var(--border)]" />}
                        <Link
                          href={l.draftId ? `/drafts/${l.draftId}` : `/store/edit/${l.listingId}`}
                          className="tap flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex-1 justify-center py-1"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                          Edit
                        </Link>
                      </>
                    )}
                    <div className="w-px h-4 bg-[var(--border)]" />
                    <button
                      onClick={() => handleDelist(l)}
                      disabled={deleting.has(l.listingId)}
                      className="tap flex items-center gap-1 text-xs flex-1 justify-center py-1 disabled:opacity-50"
                      style={{ color: "var(--danger)" }}
                    >
                      {deleting.has(l.listingId) ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      {deleting.has(l.listingId) ? "Ending..." : "End listing"}
                    </button>
                  </>
                )}
              </div>
              {l.status !== "ended" && ebayNote && ebayReviseUrl(l.listingId) && (
                <p className="text-[10px] mt-1 text-center" style={{ color: "var(--text-tertiary)" }} data-testid="ebay-signed-in-note">
                  {ebayNote}
                </p>
              )}
            </div>
            </SwipeRow>
          ))}
        </div>
      )}

      {(selectMode || isDesktop) && selected.size > 0 && (
        <div className="content-bar fixed left-0 right-0 max-w-md mx-auto px-5" style={{ bottom: "calc(88px + env(safe-area-inset-bottom) + var(--tray-offset, 0px))", zIndex: Z.actionBar }}>
          <div className="card p-3 flex flex-col gap-2">
            <p className="text-xs text-[var(--text-secondary)]">{selected.size} item{selected.size !== 1 ? "s" : ""} selected</p>
            <button
              type="button"
              onClick={() => setPriceFor(sorted.filter((l) => selected.has(l.listingId)))}
              className="btn btn-primary w-full min-h-[48px]"
            >
              <TrendingDown className="w-4 h-4" /> Lower prices ({selected.size})
            </button>
          </div>
        </div>
      )}
      <PriceSheet
        open={priceFor !== null}
        items={(priceFor ?? []).map((l) => ({ id: l.listingId, title: l.title, price: l.price, costBasis: l.costBasis ?? null }))}
        thumbnail={priceFor?.length === 1 ? priceFor[0].thumbnail : null}
        watchCount={priceFor?.length === 1 ? priceFor[0].watchCount ?? null : null}
        offerEligible={priceFor?.length === 1 ? offerEligible.has(priceFor[0].listingId) : false}
        offerAvailable={offerAvailable}
        onClose={() => setPriceFor(null)}
        onApply={applyPriceCut}
        onSendOffer={priceFor?.length === 1 ? (d) => sendWatcherOffer(priceFor[0], d) : undefined}
      />
      <Lightbox src={viewerSrc} onClose={() => setViewerSrc(null)} />
    </main>
  );
}
