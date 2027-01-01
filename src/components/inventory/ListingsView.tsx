"use client";

import CurrencyInput from "@/components/CurrencyInput";
import { Z } from "@/lib/z-layers";
import SwipeRow from "@/components/SwipeRow";
import DataTable from "@/components/DataTable";
import Lightbox from "@/components/Lightbox";
import type { RowAction } from "@/components/RowMenu";
import { useIsDesktop } from "@/lib/use-is-desktop";
import PriceSheet from "@/components/PriceSheet";
import SoldElsewhereSheet, { type SoldElsewhereTarget } from "@/components/inventory/SoldElsewhereSheet";
import { getPublishQueue } from "@/lib/publish-queue";
import type { CutRow } from "@/lib/price-cut";
import { startServerPriceRun, PRICE_CHANGED_EVENT } from "@/lib/price-runs";
import { ListSkeleton } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadSnapshot, saveSnapshot } from "@/lib/persisted-snapshot";
import Link from "next/link";
import { ArrowLeft, Loader2, ExternalLink, Shirt, Trash2, Pencil, Search, X, ChevronRight, Check, Tag, RotateCcw, MessageCircle, RefreshCw, TrendingDown } from "lucide-react";
import Toast from "@/components/Toast";
import { apiFetch } from "@/lib/api";
import { useCountUp } from "@/lib/use-count-up";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import { isStale, AGE_CHIPS, BULK_DEFAULT_AGE, HOME_DEFAULT_AGE, parseAgeDays, matchesStaleFilter, countByAge, hasWatcherData, bulkLowerLabel, type StaleFilter } from "@/lib/stale-listings";
import { buildPriceChangeRecord, isUndoable, planUndo, loadLocalPriceChange, saveLocalPriceChange, parsePriceChangeRecord, type PriceChangeRecord } from "@/lib/price-undo";
import { useInventoryEmbed } from "@/components/inventory/InventoryEmbed";
import { onEbayChanged } from "@/lib/ebay-sync-client";
import { ebayItemUrl, ebayReviseUrl, signedInAsNote } from "@/lib/ebay-links";
import { useEbayUsername } from "@/lib/use-ebay-username";
import RefreshListingsBulk from "@/components/RefreshListingsBulk";
import LiveLotIdeas from "@/components/inventory/LiveLotIdeas";

// See src/lib/page-cache.ts — shows the last merged Supabase+eBay listing
// set instantly on revisit while both phases below quietly refresh it.
const STORE_CACHE_KEY = "store:listings";

type SortKey = "newest" | "oldest" | "price-asc" | "price-desc";

/** Rows drawn at a time in the phone list. */
const ROW_PAGE = 100;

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
  /** Best Offer floor saved in Listflow (bulk cuts stay above it). */
  offerFloor?: number | null;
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
  // Stale view = an age filter: listed at least `staleMin` days (null = off).
  // Chips 30+/60+/90+/180+ or a custom number; the bulk "Lower prices"
  // button acts on exactly what's shown (age + search + toggles).
  const [staleMin, setStaleMin] = useState<number | null>(null);
  // Home's "Listings turned 30 days this week" opens just those (?maxAge=37).
  const [staleMax, setStaleMax] = useState<number | null>(null);
  const [customAgeOpen, setCustomAgeOpen] = useState(false);
  const [customAge, setCustomAge] = useState("");
  const [zeroWatchersOnly, setZeroWatchersOnly] = useState(false);
  const [skipRecent, setSkipRecent] = useState(false);
  const [skipRecentDays, setSkipRecentDays] = useState("14");
  const staleOnly = staleMin !== null;
  // Last price change, undoable for 7 days (src/lib/price-undo.ts).
  const [lastChange, setLastChange] = useState<PriceChangeRecord | null>(null);
  const [lastChangeServer, setLastChangeServer] = useState(false);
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
        throw new Error(data.error || "Couldn't load your live listings");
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
  // Bulk price runs on the server report each new price as it lands.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ listingId?: string; price?: number }>).detail;
      if (!d?.listingId || typeof d.price !== "number") return;
      setListings((prev) => prev.map((x) => (x.listingId === d.listingId ? { ...x, price: d.price as number } : x)));
    };
    window.addEventListener(PRICE_CHANGED_EVENT, on);
    return () => window.removeEventListener(PRICE_CHANGED_EVENT, on);
  }, []);
  // Deep link from the Dashboard's "Needs attention": /store?filter=stale
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("filter") !== "imported") return;
    const since = params.get("since");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once on arrival
    setTab("active");
    setImportedSince(since && Number.isFinite(Date.parse(since)) ? since : "1970-01-01T00:00:00Z");
  }, []);
  // Home's "Stale listings" link keeps 30+ (or ?age=N); the chips show either way.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("filter") !== "stale") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once on arrival
    setTab("active");
    const age = parseAgeDays(params.get("age")) ?? HOME_DEFAULT_AGE;
    setStaleMin(age);
    const maxAge = parseAgeDays(params.get("maxAge"));
    if (maxAge && maxAge > age) setStaleMax(maxAge);
    if (!(AGE_CHIPS as readonly number[]).includes(age)) { setCustomAgeOpen(true); setCustomAge(String(age)); }
    setSort("oldest");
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

  // eBay's real reason (not a generic "Network error"), plus Connect when
  // eBay isn't connected (those routes answer 400 with connect/reconnect).
  function showActionError(err: unknown, fallback: string) {
    const e = err as Error & { data?: { connect?: boolean; reconnect?: boolean } };
    if (e?.data?.connect || e?.data?.reconnect) setNeedsConnect(true);
    setError(e?.message || fallback);
  }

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
        setError(data.error ?? "Couldn't end the listing");
      } else {
        setListings((prev) => prev.filter((l) => l.listingId !== listing.listingId));
        window.dispatchEvent(new Event("listflow:counts-changed"));
      }
    } catch (err) {
      showActionError(err, "Couldn't end the listing");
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
    } catch (err) {
      showActionError(err, "Couldn't relist");
    } finally {
      setRelisting((prev) => { const next = new Set(prev); next.delete(listing.listingId); return next; });
    }
  }

  // Price sheet (swipe "Price" on one listing, or "Lower prices" on a
  // selection). Changes run in the background queue, 2 at a time with a
  // short pause between calls to stay well inside eBay's rate limits.
  const [priceFor, setPriceFor] = useState<StoreListing[] | null>(null);
  const [soldElsewhere, setSoldElsewhere] = useState<SoldElsewhereTarget | null>(null);
  const [offerEligible, setOfferEligible] = useState<Set<string>>(new Set());
  const [offerAvailable, setOfferAvailable] = useState(true);
  useEffect(() => {
    if (tab !== "active") return;
    fetch("/api/ebay/offers/watchers").then((r) => r.json()).then((d: { eligible?: string[]; available?: boolean }) => {
      setOfferEligible(new Set(d.eligible ?? []));
      setOfferAvailable(d.available !== false);
    }).catch(() => setOfferAvailable(false));
  }, [tab]);

  // The last change, from the server (any device) or else this device.
  useEffect(() => {
    if (tab !== "active") return;
    let cancelled = false;
    fetch("/api/ebay/price-changes").then((r) => r.json()).then((d: { available?: boolean; change?: unknown }) => {
      if (cancelled) return;
      const server = d.available ? parsePriceChangeRecord(d.change) : null;
      setLastChangeServer(!!d.available);
      setLastChange(server ?? (d.available ? null : loadLocalPriceChange()));
    }).catch(() => { if (!cancelled) setLastChange(loadLocalPriceChange()); });
    return () => { cancelled = true; };
  }, [tab]);

  function rememberPriceChange(rows: CutRow[]) {
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : null;
    if (!id) return;
    const rec = buildPriceChangeRecord(id, rows, new Map(listings.map((l) => [l.listingId, l.draftId])));
    if (!rec) return;
    setLastChange(rec);
    saveLocalPriceChange(rec);
    void fetch("/api/ebay/price-changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rec) })
      .then((r) => r.json()).then((d: { available?: boolean }) => setLastChangeServer(!!d.available)).catch(() => {});
  }

  async function undoLastPriceChange() {
    const rec = lastChange;
    if (!isUndoable(rec)) return;
    const current = new Map(listings.filter((l) => l.status !== "ended").map((l) => [l.listingId, l.price]));
    const { restore, skipped } = planUndo(rec, current);
    const when = new Date(rec.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    if (restore.length === 0) {
      setError(`Nothing to undo — none of the ${rec.items.length.toLocaleString("en-US")} listings from ${when} still has the lowered price (changed since, sold or ended).`);
      return;
    }
    const ok = await confirmAction({
      title: "Undo last price change?",
      message: `Puts ${restore.length.toLocaleString("en-US")} listing${restore.length !== 1 ? "s" : ""} back to the price ${restore.length !== 1 ? "they" : "it"} had before ${when}.${skipped ? ` ${skipped.toLocaleString("en-US")} skipped — their price changed since, or they sold or ended.` : ""}`,
      confirmLabel: `Restore ${restore.length.toLocaleString("en-US")} price${restore.length !== 1 ? "s" : ""}`,
    });
    if (!ok) return;
    const doneMsg = () => {
      const undone = { ...rec, undoneAt: new Date().toISOString() };
      setLastChange(null);
      saveLocalPriceChange(undone);
      if (lastChangeServer) void fetch("/api/ebay/price-changes", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: rec.id }) }).catch(() => {});
    };
    // No work lost (Dec 2026): the restore runs on the server (finishes with
    // the app closed); the in-app queue only when the server queue is off.
    const serverItems = restore.map((it) => {
      const l = listings.find((x) => x.listingId === it.listingId);
      return { listingId: it.listingId, to: it.from, from: it.to, draftId: it.draftId ?? l?.draftId ?? null, minPrice: null, title: it.title || l?.title || it.listingId, thumbnail: l?.thumbnail ?? null };
    });
    const started = await startServerPriceRun(serverItems, false, { undo: true });
    if (started.available) {
      if (started.error) { setError(started.error); return; }
      doneMsg();
      setBulkSuccessMsg(`Restoring ${(started.queued ?? 0).toLocaleString("en-US")} price${started.queued !== 1 ? "s" : ""} — you can close the app`);
      setTimeout(() => setBulkSuccessMsg(""), 5000);
      return;
    }
    const queue = getPublishQueue();
    for (const it of restore) {
      const l = listings.find((x) => x.listingId === it.listingId);
      queue.enqueueTask({
        id: `price:${it.listingId}`,
        title: it.title || l?.title || it.listingId,
        thumbnail: l?.thumbnail ?? null,
        kind: "price",
        note: `Undo: ${formatMoney(it.to)} → ${formatMoney(it.from)}`,
        run: async () => {
          await new Promise((res) => setTimeout(res, 350));
          const res = await fetch("/api/ebay/update-price", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ listingId: it.listingId, price: it.from.toFixed(2), draftId: it.draftId ?? l?.draftId ?? null }),
          });
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          if (!res.ok || data.error) return { error: data.error ?? `eBay didn't accept the price (HTTP ${res.status}).` };
          setListings((prev) => prev.map((x) => (x.listingId === it.listingId ? { ...x, price: it.from } : x)));
          return { success: true };
        },
      });
    }
    const undone = { ...rec, undoneAt: new Date().toISOString() };
    setLastChange(null);
    saveLocalPriceChange(undone);
    if (lastChangeServer) void fetch("/api/ebay/price-changes", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: rec.id }) }).catch(() => {});
    setBulkSuccessMsg(`Restoring ${restore.length.toLocaleString("en-US")} price${restore.length !== 1 ? "s" : ""} — progress shows in the tray`);
    setTimeout(() => setBulkSuccessMsg(""), 4000);
  }

  async function applyPriceCut(rows: CutRow[]) {
    const byId = new Map(listings.map((l) => [l.listingId, l]));
    const bulk = rows.length > 1;
    if (bulk) {
      // Dec 2026: bulk runs go to the server, so they finish with the app
      // closed. Falls back to the in-app queue when the server queue is off.
      const items = rows.flatMap((r) => {
        const l = byId.get(r.id);
        return l && r.to != null ? [{ listingId: l.listingId, to: r.to, from: r.from, draftId: l.draftId ?? null, minPrice: r.min ?? null, title: l.title, thumbnail: l.thumbnail ?? null }] : [];
      });
      const started = await startServerPriceRun(items, true);
      if (started.available) {
        setSelected(new Set());
        setSelectMode(false);
        if (started.error) {
          setError(started.error);
          return;
        }
        const skipped = new Set(started.skippedIds ?? []);
        rememberPriceChange(rows.filter((r) => !skipped.has(r.id)));
        const n = started.queued ?? 0;
        setBulkSuccessMsg(n
          ? `Changing ${n.toLocaleString("en-US")} price${n !== 1 ? "s" : ""} — you can close the app${skipped.size ? `. ${skipped.size.toLocaleString("en-US")} skipped (already lowered in the last 24 hours)` : ""}`
          : `Nothing to change — ${skipped.size.toLocaleString("en-US")} already lowered in the last 24 hours`);
        setTimeout(() => setBulkSuccessMsg(""), 6000);
        return;
      }
    }
    runPriceCutInApp(rows, byId, bulk);
  }

  function runPriceCutInApp(rows: CutRow[], byId: Map<string, StoreListing>, bulk: boolean) {
    const queue = getPublishQueue();
    rememberPriceChange(rows);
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
            // Bulk: the server re-checks the item's minimum and Best Offer floor.
            body: JSON.stringify({ listingId: l.listingId, price: to.toFixed(2), draftId: l.draftId, ...(bulk ? { minPrice: r.min ?? null, keepAboveOfferFloor: true } : {}) }),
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

  // One price change per row at a time (a double Enter sent two).
  const priceBusy = useRef<Set<string>>(new Set());
  async function handleUpdatePrice(listing: StoreListing) {
    const newPrice = editingPrice.get(listing.listingId);
    if (!newPrice || priceBusy.current.has(listing.listingId)) return;
    const n = Number(newPrice);
    if (!Number.isFinite(n) || n < 0.99) { setError("Enter a price of at least $0.99."); return; }
    priceBusy.current.add(listing.listingId);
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
      priceBusy.current.delete(listing.listingId);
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

  const skipDays = skipRecent ? parseAgeDays(skipRecentDays) : null;
  // "Now" for listing ages: fixed per visit (day-level ages don't need a ticking clock).
  const [ageNow] = useState(() => Date.now());
  const staleFilter: StaleFilter | null = useMemo(
    () => (staleMin === null ? null : { minDays: staleMin, maxDays: staleMax, zeroWatchersOnly, skipRecentDays: skipDays }),
    [staleMin, staleMax, zeroWatchersOnly, skipDays]
  );

  // Search (+ the "imported from eBay" deep link), before the age filter --
  // the age chips count over this set.
  const searched = useMemo(() => {
    const base = importedSince ? tabListings.filter((l) => !!l.importedAt && l.importedAt >= importedSince) : tabListings;
    if (!q) return base;
    return base.filter((l) => {
      const sku = (l.sku ?? "").toLowerCase();
      if (q.length === 1) return sku === q;
      if (sku && (sku === q || sku.startsWith(q))) return true;
      const qWords = q.split(/\s+/);
      const titleWords = l.title.toLowerCase().split(/[\s\-\/,.()&]+/);
      return qWords.every((qw) => titleWords.some((tw) => tw.startsWith(qw)));
    });
  }, [tabListings, q, importedSince]);

  const customAgeNum = parseAgeDays(customAge);
  const ageCounts = useMemo(() => {
    const ages = [...AGE_CHIPS, ...(customAgeNum && !(AGE_CHIPS as readonly number[]).includes(customAgeNum) ? [customAgeNum] : [])];
    return countByAge(searched, ages, { zeroWatchersOnly, skipRecentDays: skipDays }, ageNow);
  }, [searched, customAgeNum, zeroWatchersOnly, skipDays, ageNow]);
  const watcherData = useMemo(() => hasWatcherData(tabListings), [tabListings]);

  // Was recomputed from scratch on every render (every keystroke in search,
  // every price edit, every select-mode toggle) even though listings/search/
  // sort are the only things that actually change the result — worth
  // skipping for a store that can hold hundreds of listings.
  const filtered = useMemo(() => {
    if (!staleFilter) return searched;
    return searched.filter((l) => matchesStaleFilter(l, staleFilter, ageNow));
  }, [searched, staleFilter, ageNow]);

  function openStaleView(age: number) {
    setStaleMin(age);
    setStaleMax(null);
    setSort("oldest");
  }
  function closeStaleView() {
    setStaleMin(null);
    setStaleMax(null);
    setCustomAgeOpen(false);
  }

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
  // Phone list: draw 100 rows, more as you scroll (1,000+ rows at once made Live slow to open).
  const [shown, setShown] = useState({ n: ROW_PAGE, for: sorted });
  const shownCount = shown.for === sorted ? shown.n : ROW_PAGE;
  if (shown.for !== sorted && shown.n !== ROW_PAGE) setShown({ n: ROW_PAGE, for: sorted });
  const [moreRef, setMoreRef] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!moreRef || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setShown((cur) => ({ n: (cur.for === sorted ? cur.n : ROW_PAGE) + ROW_PAGE, for: sorted }));
    }, { rootMargin: "800px" });
    io.observe(moreRef);
    return () => io.disconnect();
  }, [moreRef, sorted]);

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
      { label: "Sold on another site…", icon: <Tag className="w-3.5 h-3.5" />, onAction: () => setSoldElsewhere({ listingId: l.listingId, draftId: l.draftId ?? null, title: l.title, price: l.price }) },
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
          className="w-11 h-11 rounded-[11px] flex items-center justify-center flex-none lg:hidden"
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
              <Link href="/inventory?status=scheduled" className="underline" style={{ color: "var(--accent-text)" }}>Scheduled</Link>
            </p>
          )}
          </>)}
        </div>
        {!loading && listings.length > 0 && tab === "active" && (
          selectMode ? (
            <button onClick={() => { setSelectMode(false); setSelected(new Set()); }} className="text-sm text-[var(--text-secondary)] lg:hidden">Cancel</button>
          ) : (
            <button onClick={() => setSelectMode(true)} className="text-sm lg:hidden" style={{ color: "var(--accent-text)" }}>Select</button>
          )
        )}
      </div>

      {!loading && !error && tab === "active" && (
        <div className="flex flex-wrap justify-end gap-2 mb-2">
          <RefreshListingsBulk mode="measure" />
          <Link href="/cleanup" className="btn text-sm inline-flex items-center gap-1.5" data-testid="open-cleanup"><Tag className="w-4 h-4" /> Clean up</Link>
          <RefreshListingsBulk />
        </div>
      )}
      {!loading && !error && tab === "active" && <LiveLotIdeas />}

      {/* One slim line instead of two big cards above every list (Home and
          More cover these too). */}
      {!loading && !error && tab === "active" && (
        <div className="flex gap-2 mb-4" data-testid="live-shortcuts">
          <Link href="/offers" className="tap btn flex-1 min-h-[44px] text-sm justify-center">
            <Tag className="w-4 h-4" /> Offers <ChevronRight className="w-4 h-4 opacity-60" />
          </Link>
          <Link href="/messages" className="tap btn flex-1 min-h-[44px] text-sm justify-center">
            <MessageCircle className="w-4 h-4" /> Messages <ChevronRight className="w-4 h-4 opacity-60" />
          </Link>
        </div>
      )}

      {!embed && !loading && !error && listings.length > 0 && (
        <div className="flex gap-1 p-1 rounded-xl mb-4 lg:max-w-sm" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <button
            onClick={() => { setTab("active"); setSelectMode(false); setSelected(new Set()); closeStaleView(); }}
            className="flex-1 text-sm py-1.5 rounded-lg transition-colors"
            style={tab === "active" ? { background: "var(--bg-surface)", color: "var(--text-primary)", fontWeight: 500 } : { color: "var(--text-secondary)" }}
          >
            Active ({activeCount})
          </button>
          <button
            onClick={() => { setTab("ended"); setSelectMode(false); setSelected(new Set()); closeStaleView(); }}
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
          {tab === "active" && !staleOnly && staleCount > 0 && (
            <button
              type="button"
              onClick={() => openStaleView(BULK_DEFAULT_AGE)}
              className="self-start text-xs font-medium px-3 py-1.5 rounded-full transition-colors"
              style={{ background: "var(--glass)", color: "var(--text-secondary)", border: "1px solid var(--glass-line)" }}
              data-testid="stale-entry"
            >
              Stale listings · {(ageCounts.get(BULK_DEFAULT_AGE) ?? 0).toLocaleString("en-US")} listed {BULK_DEFAULT_AGE}+ days
            </button>
          )}
          {tab === "active" && staleOnly && (
            <div className="flex flex-col gap-2" data-testid="stale-controls">
              {staleMax !== null && staleMin !== null && (
                <p className="text-xs flex items-center gap-2" data-testid="stale-week">
                  <span>Only listings that turned {staleMin} days this week.</span>
                  <button type="button" className="underline" onClick={() => setStaleMax(null)}>Show all {staleMin}+ days</button>
                </p>
              )}
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Listed at least">
                <span className="text-xs text-[var(--text-secondary)] mr-0.5">Listed</span>
                {AGE_CHIPS.map((a) => {
                  const on = !customAgeOpen && staleMin === a;
                  return (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={on}
                      onClick={() => { setCustomAgeOpen(false); openStaleView(a); }}
                      className="text-xs font-medium px-3 py-1.5 rounded-full tabular-nums"
                      style={on
                        ? { background: "var(--warning-bg)", color: "var(--danger)", border: "1px solid var(--warning-border)" }
                        : { background: "var(--glass)", color: "var(--text-secondary)", border: "1px solid var(--glass-line)" }}
                    >
                      {a}+ days · {(ageCounts.get(a) ?? 0).toLocaleString("en-US")}
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={customAgeOpen}
                  onClick={() => { setCustomAgeOpen(true); if (customAgeNum) openStaleView(customAgeNum); }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full tabular-nums"
                  style={customAgeOpen
                    ? { background: "var(--warning-bg)", color: "var(--danger)", border: "1px solid var(--warning-border)" }
                    : { background: "var(--glass)", color: "var(--text-secondary)", border: "1px solid var(--glass-line)" }}
                >
                  Custom{customAgeOpen && customAgeNum ? ` · ${(ageCounts.get(customAgeNum) ?? 0).toLocaleString("en-US")}` : ""}
                </button>
                <button type="button" onClick={closeStaleView} className="tap p-1.5" aria-label="Show all listings">
                  <X className="w-4 h-4 text-[var(--text-tertiary)]" />
                </button>
              </div>
              {customAgeOpen && (
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  At least
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    className="input w-20 py-1"
                    value={customAge}
                    autoFocus
                    onChange={(e) => {
                      setCustomAge(e.target.value);
                      const n = parseAgeDays(e.target.value);
                      if (n) openStaleView(n);
                    }}
                    aria-label="Minimum days listed"
                  />
                  days
                </label>
              )}
              <div className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                {watcherData && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={zeroWatchersOnly} onChange={(e) => setZeroWatchersOnly(e.target.checked)} />
                    Only items with 0 watchers
                  </label>
                )}
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={skipRecent} onChange={(e) => setSkipRecent(e.target.checked)} />
                  Skip items listed in the last
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    className="input w-16 py-0.5"
                    value={skipRecentDays}
                    onChange={(e) => { setSkipRecentDays(e.target.value); setSkipRecent(true); }}
                    aria-label="Skip items listed in the last N days"
                  />
                  days
                </label>
              </div>
            </div>
          )}
          {tab === "active" && staleFilter && sorted.length > 0 && (
            <button
              type="button"
              onClick={() => setPriceFor(sorted)}
              className="tap self-stretch lg:self-start lg:px-6 min-h-[48px] rounded-2xl text-sm font-semibold flex items-center justify-center gap-2"
              style={{ background: "var(--accent)", color: "white" }}
              data-testid="bulk-lower"
            >
              <TrendingDown className="w-4 h-4" /> {bulkLowerLabel(sorted.length, staleFilter, search)}
            </button>
          )}
          {tab === "active" && isUndoable(lastChange) && (
            <button
              type="button"
              onClick={() => void undoLastPriceChange()}
              className="self-start text-xs font-medium px-3 py-1.5 rounded-full flex items-center gap-1.5"
              style={{ background: "var(--glass)", color: "var(--text-primary)", border: "1px solid var(--glass-line)" }}
              data-testid="undo-price-change"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Undo last price change ({lastChange.items.length.toLocaleString("en-US")} · {new Date(lastChange.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })})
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
          <p className="text-sm text-[var(--text-secondary)]">
            {q ? <>No listings match &ldquo;{search.trim()}&rdquo;{staleFilter ? ` listed ${staleFilter.minDays}+ days` : ""}.</> : staleFilter ? `No listings listed ${staleFilter.minDays}+ days with these settings.` : "No listings match."}
          </p>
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
                    <span className="flex-none px-1.5 py-0.5 rounded-full text-xs font-semibold" style={{ background: "var(--warning-bg)", color: "var(--danger)", border: "1px solid var(--warning-border)" }}>Stale</span>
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
                  <button type="button" tabIndex={-1} onClick={() => setPriceFor([l])} title="Change price" className="tabular-nums font-semibold rounded-md px-1.5 py-0.5 hover:bg-[var(--accent-tint)] hover:text-[var(--accent-text)]">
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
          {sorted.slice(0, shownCount).map((l, rowIndex) => (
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
                      <button type="button" aria-label="Save price" onClick={() => handleUpdatePrice(l)} disabled={savingPrice.has(l.listingId)} className="w-11 h-11 flex items-center justify-center" style={{ color: "var(--success)" }}>
                        {savingPrice.has(l.listingId) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      </button>
                      <button type="button" aria-label="Cancel price change" onClick={() => setEditingPrice((prev) => { const next = new Map(prev); next.delete(l.listingId); return next; })} className="w-11 h-11 flex items-center justify-center text-[var(--text-tertiary)]">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <p
                      className={`text-xs text-[var(--text-secondary)] mt-0.5 ${l.status === "ended" ? "" : "cursor-pointer hover:text-[var(--accent-text)]"}`}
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
                      {l.price == null && l.status !== "ended" && <span className="ml-1 opacity-40 text-xs">edit</span>}
                      {l.status !== "ended" && (() => {
                        return isStale(l.startTime) ? (
                          <span
                            className="inline-flex items-center ml-1.5 px-1.5 py-0.5 rounded-full text-xs font-semibold align-middle"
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
                      style={{ color: "var(--accent-text)" }}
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
                    {/* "Edit on eBay" lives in the row's ... menu (plan item 8):
                        two "Edit" buttons side by side were easy to mix up. */}
                    {ebayItemUrl(l.listingId) && (
                      <a
                        href={ebayItemUrl(l.listingId)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tap flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex-1 justify-center py-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        View on eBay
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
            </div>
            </SwipeRow>
          ))}
          {shownCount < sorted.length && (
            <div ref={setMoreRef} className="py-3 text-center">
              <button type="button" className="btn text-sm min-h-[44px] px-4" onClick={() => setShown({ n: shownCount + ROW_PAGE, for: sorted })}>
                Show more ({(sorted.length - shownCount).toLocaleString("en-US")} left)
              </button>
            </div>
          )}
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
      <SoldElsewhereSheet
        key={soldElsewhere?.listingId ?? "none"}
        item={soldElsewhere}
        onClose={() => setSoldElsewhere(null)}
        onDone={(id) => {
          setSoldElsewhere(null);
          setListings((prev) => prev.filter((x) => x.listingId !== id));
          window.dispatchEvent(new Event("listflow:counts-changed"));
        }}
      />
      <PriceSheet
        open={priceFor !== null}
        items={(priceFor ?? []).map((l) => ({ id: l.listingId, title: l.title, price: l.price, costBasis: l.costBasis ?? null, offerFloor: l.offerFloor ?? null }))}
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
