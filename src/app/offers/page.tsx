"use client";

import { BuyerTabs } from "@/components/buyers/BuyerTabs";
import { goBack } from "@/lib/back-nav";
import CurrencyInput from "@/components/CurrencyInput";
import { formatMoney } from "@/lib/format";
import { counterPresets } from "@/lib/counter-presets";
import { suggestOfferAnswer, suggestionLabel, judgeOffer, type OfferSuggestion, type OfferJudgement } from "@/lib/offer-suggest";
import { applyExclusions, compsLite, answerAllPlan } from "@/lib/offer-advice";
import type { OfferComps } from "@/lib/offer-comps";
import { VerdictPill, PastSalesLine, PriceBar, PastSalesSheet } from "@/components/offers/OfferAdvice";
import { ListSkeleton } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, RefreshCw, Shirt, Tag, Check, X, PencilLine, Sparkles } from "lucide-react";
import Toast from "@/components/Toast";
import LoadFailed from "@/components/LoadFailed";
import { apiFetch } from "@/lib/api";
import { getPageCache, setPageCache } from "@/lib/page-cache";

interface PendingOffer {
  itemId: string;
  title: string;
  thumbnail: string | null;
  askingPrice: number | null;
  bestOfferId: string;
  buyerUserId: string | null;
  offerPrice: number | null;
  quantity: number;
  expirationTime: string | null;
  buyerMessage: string | null;
}

function offerKey(o: PendingOffer): string {
  return `${o.itemId}-${o.bestOfferId}`;
}

// Deliberately doesn't assume a fixed expiration window (eBay's own docs
// aren't consistent about whether it's 24 or 48 hours) -- just formats
// whatever ExpirationTime the API actually returned.
function formatExpiration(dateStr: string | null): string {
  if (!dateStr) return "";
  const ms = new Date(dateStr).getTime() - Date.now();
  if (Number.isNaN(ms)) return "";
  if (ms <= 0) return "Expired";
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) {
    const mins = Math.max(1, Math.floor(ms / 60000));
    return `Expires in ${mins}m`;
  }
  if (hours < 48) return `Expires in ${hours}h`;
  return `Expires in ${Math.floor(hours / 24)}d`;
}

function pctOfAsking(offerPrice: number | null, askingPrice: number | null): string | null {
  if (offerPrice == null || askingPrice == null || askingPrice <= 0) return null;
  return `${Math.round((offerPrice / askingPrice) * 100)}% of asking`;
}

// See src/lib/page-cache.ts — shows the last-loaded offers list instantly
// on revisit while load() quietly refreshes it in the background.
const OFFERS_CACHE_KEY = "offers:list";
const EXCLUDED_KEY = "offers:not-like-this";

interface OfferHint { floor: number | null; listedAt: string | null; cost?: number | null; watchers?: number | null; comps?: OfferComps | null }

function readExcluded(): Record<string, string[]> {
  try { return JSON.parse(localStorage.getItem(EXCLUDED_KEY) || "{}") as Record<string, string[]>; } catch { return {}; }
}

export default function OffersPage() {
  const router = useRouter();
  const [offers, setOffers] = useState<PendingOffer[]>(() => getPageCache<PendingOffer[]>(OFFERS_CACHE_KEY) ?? []);
  const [loading, setLoading] = useState(() => getPageCache<PendingOffer[]>(OFFERS_CACHE_KEY) === undefined);
  const [error, setError] = useState<string | null>(null);
  // Load failed (not an empty list): keeps a Retry card up after the toast closes.
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [needsConnect, setNeedsConnect] = useState(false);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [listingsChecked, setListingsChecked] = useState(0);
  const [responding, setResponding] = useState<Set<string>>(new Set());
  const [counterOpenKey, setCounterOpenKey] = useState<string | null>(null);
  const [counterPrices, setCounterPrices] = useState<Record<string, string>>({});
  // Round 5: own floor + listing date per item, for the suggested answer.
  const [hints, setHints] = useState<Record<string, OfferHint>>({});
  const [feePercent, setFeePercent] = useState<number | null>(null);
  // Past sales the seller marked "Not like this one", per offer item (this device).
  const [excluded, setExcluded] = useState<Record<string, string[]>>({});
  const [salesSheetItem, setSalesSheetItem] = useState<string | null>(null);
  const [answeringAll, setAnsweringAll] = useState(false);

  // Guards against out-of-order responses: the silent load fired on mount
  // and a manual refresh-button click can now overlap (e.g. tapping
  // refresh right after landing on a cached page). Each load() call stamps
  // its own id here; if a response comes back after a newer call has
  // already started, it's discarded instead of overwriting fresher state
  // or clearing the loading spinner out from under a request that's still
  // in flight.
  const loadIdRef = useRef(0);

  useEffect(() => {
    load({ silent: getPageCache<PendingOffer[]>(OFFERS_CACHE_KEY) !== undefined });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage exists only in the browser
    setExcluded(readExcluded());
  }, []);

  // Opened from a single-offer alert (/offers#offer-<id>): bring that card into view once.
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (scrolledRef.current || !offers.length || typeof window === "undefined") return;
    const id = window.location.hash.slice(1);
    if (!id.startsWith("offer-")) return;
    const el = document.getElementById(id);
    if (el) { scrolledRef.current = true; el.scrollIntoView({ block: "start", behavior: "smooth" }); }
  }, [offers]);

  function setItemExcluded(itemId: string, ids: string[]) {
    setExcluded((prev) => {
      const next = { ...prev, [itemId]: ids };
      if (!ids.length) delete next[itemId];
      try { localStorage.setItem(EXCLUDED_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }

  useEffect(() => {
    const ids = [...new Set(offers.map((o) => o.itemId))].filter((id) => !(id in hints));
    if (!ids.length) return;
    const titles = Object.fromEntries(offers.filter((o) => ids.includes(o.itemId)).map((o) => [o.itemId, o.title]));
    apiFetch<{ hints?: Record<string, OfferHint>; feePercent?: number | null }>("/api/ebay/offers/hints", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemIds: ids, titles }),
      timeoutMs: 45_000,
    }).then((r) => {
      if (r.feePercent != null) setFeePercent(r.feePercent);
      setHints((h) => ({ ...h, ...Object.fromEntries(ids.map((id) => [id, r.hints?.[id] ?? { floor: null, listedAt: null }])) }));
    }, () => setHints((h) => ({ ...h, ...Object.fromEntries(ids.map((id) => [id, { floor: null, listedAt: null }])) })));
  }, [offers, hints]);

  function compsFor(o: PendingOffer): OfferComps | null {
    return applyExclusions(hints[o.itemId]?.comps ?? null, excluded[o.itemId]);
  }

  function adviceInput(o: PendingOffer) {
    const h = hints[o.itemId];
    const age = h?.listedAt ? (Date.now() - Date.parse(h.listedAt)) / 86_400_000 : null;
    return {
      asking: o.askingPrice, offer: o.offerPrice, floor: h?.floor ?? null, ageDays: age != null && Number.isFinite(age) ? age : null,
      comps: compsLite(compsFor(o)), cost: h?.cost ?? null, feePercent, watchers: h?.watchers ?? null,
    };
  }

  function suggestionFor(o: PendingOffer): OfferSuggestion | null {
    return suggestOfferAnswer(adviceInput(o));
  }

  function judgementFor(o: PendingOffer): OfferJudgement | null {
    return judgeOffer(adviceInput(o));
  }

  async function doSuggestion(o: PendingOffer, sug: OfferSuggestion) {
    if (sug.action === "accept") return handleAccept(o);
    if (sug.action === "decline") return handleDecline(o);
    if (!(await confirmAction({ title: `Counter at $${(sug.counterPrice ?? 0).toFixed(2)}?`, message: `Sent to ${o.buyerUserId ?? "the buyer"} for "${o.title}".`, confirmLabel: "Send counter" }))) return;
    return respond(o, "counter", sug.counterPrice);
  }

  async function answerAll() {
    if (answeringAll) return;
    const entries = offers.flatMap((o) => {
      const sug = suggestionFor(o);
      if (!sug) return [];
      const j = judgementFor(o);
      return [{ item: o, sug, verdict: j?.verdict ?? null, pct: j?.pct ?? null, sure: compsLite(compsFor(o))?.confidence === "sure" }];
    });
    const { send, left } = answerAllPlan(entries);
    if (!send.length) { setError("Every offer here needs a look from you first (too low, or an accept without solid past sales)."); return; }
    const n = (a: string) => send.filter((x) => x.sug.action === a).length;
    const parts = [n("accept") ? `${n("accept")} accept${n("accept") === 1 ? "" : "s"}` : "", n("counter") ? `${n("counter")} counter${n("counter") === 1 ? "" : "s"}` : "", n("decline") ? `${n("decline")} decline${n("decline") === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
    if (!(await confirmAction({ title: `Answer ${send.length} offer${send.length === 1 ? "" : "s"}?`, message: `Sending ${send.length}: ${parts}.${left.length ? ` ${left.length} left for you.` : ""} Buyers see it right away; this can't be undone.`, confirmLabel: "Send all" }))) return;
    setAnsweringAll(true);
    try {
      for (const { item: o, sug } of send) await respond(o, sug.action, sug.counterPrice);
    } finally {
      setAnsweringAll(false);
    }
  }

  // Mirror the merged list back into the cache so the next visit
  // (within this tab, before it backgrounds) can paint instantly.
  useEffect(() => { setPageCache(OFFERS_CACHE_KEY, offers); }, [offers]);

  async function load(opts: { silent?: boolean } = {}) {
    const requestId = ++loadIdRef.current;
    if (!opts.silent) setLoading(true);
    setError(null);
    setLoadFailed(null);
    setNeedsConnect(false);
    setNeedsReconnect(false);
    try {
      const data = await apiFetch<{
        offers?: PendingOffer[];
        listingsChecked?: number;
        truncated?: boolean;
        error?: string;
        connect?: boolean;
        reconnect?: boolean;
      }>("/api/ebay/offers");
      // A newer load() call started while this one was in flight -- let
      // that one's result stand instead of this (now stale) response.
      if (requestId !== loadIdRef.current) return;
      if (data.error) {
        setError(data.error);
        setLoadFailed(data.error);
        setNeedsConnect(!!data.connect);
        setNeedsReconnect(!!data.reconnect);
        // Don't clear the list on a transient error -- this branch also
        // fires for routine eBay hiccups (not just a real disconnect), and
        // load() runs silently on every revisit within the page-cache
        // window (src/lib/page-cache.ts). Wiping a good cached list the
        // moment a background refresh hits a blip would make a passing
        // eBay error look worse than doing nothing at all -- same
        // "fall back to what we already had" reasoning store/page.tsx
        // uses for its own eBay failures.
        return;
      }
      setOffers(data.offers ?? []);
      setListingsChecked(data.listingsChecked ?? 0);
      setTruncated(!!data.truncated);
    } catch (err) {
      if (requestId !== loadIdRef.current) return;
      setError((err as Error)?.message || "Failed to load pending offers");
      setLoadFailed((err as Error)?.message || "Failed to load pending offers");
    } finally {
      if (requestId === loadIdRef.current) setLoading(false);
    }
  }

  // What the advisor showed when the seller answered, saved with the answer for checking later.
  function adviceLog(o: PendingOffer) {
    const sug = suggestionFor(o), j = judgementFor(o), c = compsFor(o);
    return {
      offer: o.offerPrice, asking: o.askingPrice, suggestedAction: sug?.action ?? null, suggestedCounter: sug?.counterPrice ?? null, verdict: j?.verdict ?? null,
      compsTier: c?.tier ?? null, compsConfidence: c?.confidence ?? null, compsMedian: c?.summary?.median ?? null, compsCount: c?.summary?.count ?? null,
    };
  }

  async function respond(offer: PendingOffer, action: "accept" | "decline" | "counter", counterPriceNum?: number) {
    const key = offerKey(offer);
    setResponding((prev) => new Set(prev).add(key));
    setError(null);
    try {
      const data = await apiFetch<{ error?: string; success?: boolean }>("/api/ebay/offers/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: offer.itemId,
          bestOfferId: offer.bestOfferId,
          action,
          ...(action === "counter" ? { counterPrice: counterPriceNum, quantity: offer.quantity } : {}),
          advice: adviceLog(offer),
        }),
      });
      if (data.error) throw new Error(data.error);
      setOffers((prev) => prev.filter((o) => offerKey(o) !== key));
      setCounterOpenKey((k) => (k === key ? null : k));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResponding((prev) => { const next = new Set(prev); next.delete(key); return next; });
    }
  }

  async function handleAccept(offer: PendingOffer) {
    const amount = offer.offerPrice != null ? `$${offer.offerPrice.toFixed(2)}` : "this offer";
    if (!(await confirmAction({ title: `Accept ${amount}?`, message: `${offer.buyerUserId ?? "The buyer"}'s offer for "${offer.title}". This can't be undone.`, confirmLabel: "Accept offer" }))) return;
    respond(offer, "accept");
  }

  async function handleDecline(offer: PendingOffer) {
    if (!(await confirmAction({ title: "Decline this offer?", message: `${offer.buyerUserId ?? "The buyer"}'s offer on "${offer.title}". This can't be undone.`, confirmLabel: "Decline", destructive: true }))) return;
    respond(offer, "decline");
  }

  // One counter at a time per offer: a second Enter/tap while the confirm
  // is open (or the first is sending) does nothing.
  const counterBusy = useRef<Set<string>>(new Set());
  async function handleCounterSubmit(offer: PendingOffer) {
    const key = offerKey(offer);
    if (counterBusy.current.has(key) || responding.has(key)) return;
    const priceNum = Number(counterPrices[key]);
    if (!counterPrices[key] || !Number.isFinite(priceNum) || priceNum <= 0) {
      setError("Enter a valid counter price.");
      return;
    }
    if (offer.offerPrice != null && priceNum <= offer.offerPrice) {
      setError(`That's not above the buyer's offer (${formatMoney(offer.offerPrice)}). Accept it instead, or counter higher.`);
      return;
    }
    if (offer.askingPrice != null && priceNum >= offer.askingPrice) {
      setError(`A counter has to be below your asking price (${formatMoney(offer.askingPrice)}).`);
      return;
    }
    counterBusy.current.add(key);
    try {
      if (!(await confirmAction({ title: `Counter at $${priceNum.toFixed(2)}?`, message: `Sent to ${offer.buyerUserId ?? "the buyer"} for "${offer.title}".`, confirmLabel: "Send counter" }))) return;
      await respond(offer, "counter", priceNum);
    } finally {
      counterBusy.current.delete(key);
    }
  }

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8 overflow-hidden" style={{ viewTransitionName: "offers-panel" }}>
      <div
        className="bloom d1 stagger"
        style={{ width: 240, height: 240, top: -70, left: -60, background: "var(--glow-primary)" }}
      />
      <div
        className="bloom d1 stagger"
        style={{ width: 200, height: 200, top: 10, right: -70, background: "var(--glow-secondary)" }}
      />

      <div className="flex items-center gap-3 mb-6">
        <button
          type="button"
          onClick={() => goBack(router)}
          aria-label="Back"
          className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none"
          style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-medium">Offers</h1>
          {!loading && !error && !loadFailed && (
            <p className="text-xs text-[var(--text-secondary)]">
              {offers.length === 0
                ? "No offers awaiting a response"
                : `${offers.length} offer${offers.length !== 1 ? "s" : ""} awaiting a response`}
            </p>
          )}
        </div>
        <button
          onClick={() => load()}
          disabled={loading}
          aria-label="Refresh offers"
          title="Refresh offers"
          className="w-11 h-11 flex items-center justify-center rounded-lg hover:bg-[var(--bg-page)] transition-colors"
        >
          {loading
            ? <Loader2 className="w-4 h-4 animate-spin text-[var(--text-secondary)]" />
            : <RefreshCw className="w-4 h-4 text-[var(--text-secondary)]" />
          }
        </button>
      </div>

      <BuyerTabs current="/offers" />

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

      {!loading && !error && !loadFailed && truncated && (
        <p className="text-[11px] text-[var(--text-tertiary)] mb-3 leading-relaxed">
          Partial list: eBay only let us check your first {listingsChecked} active listings this time, so some offers may be missing. Tap refresh in a minute to try again.
        </p>
      )}

      {loadFailed && !loading && offers.length === 0 && <LoadFailed what="pending offers" message={loadFailed} onRetry={() => void load()} />}

      {loading && <ListSkeleton label="Checking your active listings for offers…" />}

      {!loading && !error && !loadFailed && offers.length === 0 && (
        <div className="card p-10 text-center">
          <Tag className="w-8 h-8 mx-auto mb-3 text-[var(--text-tertiary)]" />
          <p className="text-sm font-medium mb-1">All caught up!</p>
          <p className="text-xs text-[var(--text-secondary)]">No pending Best Offers right now.</p>
        </div>
      )}

      {!loading && offers.length > 1 && offers.some((o) => suggestionFor(o)) && (
        <div className="card p-3 mb-3 flex items-center gap-3" data-testid="offers-answer-all">
          <Sparkles className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <p className="flex-1 text-xs" style={{ color: "var(--text-secondary)" }}>Each offer below has a suggested answer from your own prices, floors and how long items have been up. Offers expire in about 48 hours.</p>
          <button type="button" className="btn btn-primary text-sm min-h-[44px]" disabled={answeringAll} onClick={() => void answerAll()}>
            {answeringAll ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Answer all
          </button>
        </div>
      )}

      {!loading && offers.length > 0 && (
        <div className="flex flex-col gap-2 lg:grid lg:grid-cols-2 xl:grid-cols-3 lg:gap-3 lg:items-start">
          {offers.map((offer, i) => {
            const key = offerKey(offer);
            const isResponding = responding.has(key);
            const pct = pctOfAsking(offer.offerPrice, offer.askingPrice);
            const expiration = formatExpiration(offer.expirationTime);
            const counterOpen = counterOpenKey === key;

            return (
              <div key={key} id={`offer-${offer.bestOfferId}`} className={`card stagger p-3 ${i < 6 ? `d${i + 1}` : ""}`} style={{ scrollMarginTop: 16 }}>
                {(() => {
                  const j = judgementFor(offer);
                  if (!j || !(offer.itemId in hints)) return null;
                  return (
                    <div className="mb-2" data-testid="offer-judgement">
                      <div className="flex items-center gap-2">
                        <VerdictPill verdict={j.verdict} />
                        <span className="text-lg font-semibold">{offer.offerPrice != null ? `$${offer.offerPrice.toFixed(2)}` : ""} offer</span>
                      </div>
                      <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>{j.reason}</p>
                    </div>
                  );
                })()}
                <div className="flex items-start gap-3">
                  {offer.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={offer.thumbnail}
                      alt={offer.title}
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
                    <p className="text-sm font-medium truncate">{offer.title || "Untitled listing"}</p>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                      {offer.buyerUserId ?? "Unknown buyer"}
                      {offer.quantity > 1 ? ` · qty ${offer.quantity}` : ""}
                    </p>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <span className="text-sm font-semibold" style={{ color: "var(--accent)" }}>
                        {offer.offerPrice != null ? `$${offer.offerPrice.toFixed(2)}` : "—"}
                      </span>
                      {offer.askingPrice != null && (
                        <span className="text-xs text-[var(--text-tertiary)]">
                          of ${offer.askingPrice.toFixed(2)} asking{pct ? ` (${pct})` : ""}
                        </span>
                      )}
                    </div>
                    {expiration && (
                      <p className="text-[11px] mt-0.5" style={{ color: expiration === "Expired" ? "var(--danger)" : offer.expirationTime && Date.parse(offer.expirationTime) - Date.now() < 6 * 3_600_000 ? "var(--warning-border)" : "var(--text-tertiary)" }}>
                        {expiration}
                      </p>
                    )}
                    {offer.buyerMessage && (
                      <p className="text-xs text-[var(--text-secondary)] mt-1 italic truncate">&ldquo;{offer.buyerMessage}&rdquo;</p>
                    )}
                  </div>
                </div>

                {offer.itemId in hints && (() => {
                  const j = judgementFor(offer), comps = compsFor(offer), h = hints[offer.itemId];
                  return (
                    <div className="mt-2">
                      {j && offer.offerPrice != null && (
                        <p className="text-xs" data-testid="offer-keep">
                          You&apos;d keep about <span className="font-semibold">${j.keep.toFixed(2)}</span> after eBay fees{h?.cost ? " and your cost" : ""}
                        </p>
                      )}
                      <PastSalesLine comps={comps} onOpen={() => setSalesSheetItem(offer.itemId)} />
                      <PriceBar comps={comps} floor={h?.floor ?? null} asking={offer.askingPrice} offer={offer.offerPrice} />
                    </div>
                  );
                })()}

                {!(offer.itemId in hints) && <p className="text-[11px] mt-2 flex items-center gap-1" style={{ color: "var(--text-tertiary)" }}><Loader2 className="w-3 h-3 animate-spin" /> Checking your past sales…</p>}

                {(() => {
                  const sug = suggestionFor(offer);
                  if (!sug || !(offer.itemId in hints)) return null;
                  return (
                    <div className="mt-2 rounded-xl px-3 py-2 flex items-center gap-2 text-xs" style={{ background: "var(--accent-tint)" }} data-testid="offer-suggestion">
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold">Suggested: {suggestionLabel(sug)}</p>
                        <p style={{ color: "var(--text-secondary)" }}>{sug.reason}</p>
                      </div>
                      <button type="button" className="btn text-sm min-h-[40px] shrink-0" disabled={isResponding || answeringAll} onClick={() => void doSuggestion(offer, sug)}>Do it</button>
                    </div>
                  );
                })()}

                <div className="flex items-center gap-3 mt-3">
                  <button
                    onClick={() => handleAccept(offer)}
                    disabled={isResponding}
                    className="flex-1 flex items-center justify-center gap-1 text-sm font-medium min-h-[44px] tap rounded-xl"
                    style={{ background: "color-mix(in srgb, var(--success) 16%, var(--bg-surface))", color: "var(--success)" }}
                  >
                    <Check className="w-3.5 h-3.5" /> Accept{offer.offerPrice != null ? ` $${offer.offerPrice.toFixed(2)}` : ""}
                  </button>
                  <button
                    onClick={() => setCounterOpenKey(counterOpen ? null : key)}
                    disabled={isResponding}
                    className="flex-1 flex items-center justify-center gap-1 text-sm font-medium min-h-[44px] tap rounded-xl"
                    style={{ background: "var(--glass)", border: "1px solid var(--glass-line)", color: "var(--text-primary)" }}
                  >
                    <PencilLine className="w-3.5 h-3.5" /> Counter
                  </button>
                  <button
                    onClick={() => handleDecline(offer)}
                    disabled={isResponding}
                    className="flex-1 flex items-center justify-center gap-1 text-sm font-medium min-h-[44px] tap rounded-xl"
                    style={{ background: "color-mix(in srgb, var(--danger) 12%, var(--bg-surface))", color: "var(--danger)" }}
                  >
                    <X className="w-3.5 h-3.5" /> Decline
                  </button>
                </div>

                {isResponding && (
                  <p className="text-[11px] text-[var(--text-tertiary)] mt-2 flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" /> Sending to eBay...
                  </p>
                )}

                {counterOpen && !isResponding && counterPresets(offer.askingPrice, offer.offerPrice).length > 0 && (
                  <div className="flex gap-1.5 mt-3 pt-3" style={{ borderTop: "1px solid var(--border)" }}>
                    {counterPresets(offer.askingPrice, offer.offerPrice).map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setCounterPrices((prev) => ({ ...prev, [key]: p.price.toFixed(2) }))}
                        className="tap flex-1 rounded-xl min-h-[44px] text-xs font-semibold flex flex-col items-center justify-center"
                        style={{
                          background: counterPrices[key] === p.price.toFixed(2) ? "var(--accent-tint)" : "var(--glass)",
                          border: `1px solid ${counterPrices[key] === p.price.toFixed(2) ? "var(--accent)" : "var(--glass-line)"}`,
                        }}
                      >
                        <span>{formatMoney(p.price)}</span>
                        <span className="text-[10px] font-medium" style={{ color: "var(--text-tertiary)" }}>{p.label}</span>
                      </button>
                    ))}
                  </div>
                )}
                {counterOpen && !isResponding && (
                  <div className="flex items-center gap-2 mt-2">
                    <CurrencyInput
                        className="flex-1"
                        inputClassName="text-sm"
                        placeholder="Counter price"
                        value={counterPrices[key] ?? ""}
                        onChange={(v) => setCounterPrices((prev) => ({ ...prev, [key]: v }))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") { e.preventDefault(); void handleCounterSubmit(offer); }
                          if (e.key === "Escape") { e.preventDefault(); setCounterOpenKey(null); }
                        }}
                        aria-label={`Counter price for ${offer.title || "this listing"}`}
                      />
                    <button
                      type="button"
                      disabled={isResponding}
                      onClick={() => handleCounterSubmit(offer)}
                      className="text-xs font-medium px-4 min-h-[44px] tap rounded-lg flex-shrink-0 disabled:opacity-50"
                      style={{ background: "var(--accent)", color: "#fff" }}
                    >
                      Send
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(() => {
        const o = offers.find((x) => x.itemId === salesSheetItem);
        return (
          <PastSalesSheet
            open={!!o}
            onClose={() => setSalesSheetItem(null)}
            comps={o ? compsFor(o) : null}
            excluded={o ? excluded[o.itemId] ?? [] : []}
            onExclude={(lid) => o && setItemExcluded(o.itemId, [...(excluded[o.itemId] ?? []), lid])}
            onRestore={() => o && setItemExcluded(o.itemId, [])}
          />
        );
      })()}
    </main>
  );
}
