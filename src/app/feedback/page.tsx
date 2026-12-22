"use client";

// Buyers -> Reviews (Dec 22, 2026; Sel's idea). The newest reviews from
// buyers, the ones that need an answer first, each with a suggested reply to
// edit. Replies are public, one per review and permanent, so every post asks
// first. Leaving feedback FOR buyers is folded at the bottom.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, Loader2, MessageSquareQuote, RefreshCw, Star } from "lucide-react";
import { BuyerTabs } from "@/components/buyers/BuyerTabs";
import ReviewCard from "@/components/buyers/ReviewCard";
import { EmptyState, ListSkeleton } from "@/components/ui";
import LoadFailed from "@/components/LoadFailed";
import { Row } from "@/components/V3Settings";
import { useSpeedSettings } from "@/components/SpeedSettings";
import { goBack } from "@/lib/back-nav";
import { apiFetch } from "@/lib/api";
import { confirmAction } from "@/lib/confirm";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import type { ReviewCardData } from "@/lib/review-replies";

interface ReviewsResponse {
  reviews?: ReviewCardData[];
  counts?: { positive: number; neutral: number; negative: number };
  awaiting?: number | null;
  /** eBay's feedback permission (only for leaving feedback for buyers). */
  canLeave?: boolean;
  connect?: boolean;
  reconnect?: boolean;
  error?: string;
}
type Filter = "needs" | "all" | "replied";

const CACHE_KEY = "feedback:reviews";
const DRAFTS_KEY = "listflow-review-replies";
const PAGE = 20;

// Edited replies stay on the device until posted (a closed tab loses nothing).
function loadDrafts(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}
function saveDrafts(d: Record<string, string>) {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(Object.fromEntries(Object.entries(d).slice(-50))));
  } catch {
    /* private mode: typing still works */
  }
}

export default function ReviewsPage() {
  const router = useRouter();
  const [data, setData] = useState<ReviewsResponse | null>(() => getPageCache<ReviewsResponse>(CACHE_KEY) ?? null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [undo, setUndo] = useState<ReviewCardData | null>(null);
  const loadId = useRef(0);
  const { s, save } = useSpeedSettings();

  async function load(fresh = false) {
    const id = ++loadId.current;
    setLoading(true);
    try {
      const d = await apiFetch<ReviewsResponse>(`/api/ebay/feedback${fresh ? "?refresh=1" : ""}`, { timeoutMs: 45_000 });
      if (id !== loadId.current) return;
      // A hiccup keeps the last list on screen.
      setData((prev) => (d.reviews ? d : { ...(prev ?? {}), error: d.error, connect: d.connect, reconnect: d.reconnect }));
      if (d.reviews) {
        setPageCache(CACHE_KEY, d);
        // Opens on what needs an answer; after that the seller's choice stays.
        setFilter((f) => f ?? (d.reviews!.some((r) => r.needsReply) ? "needs" : "all"));
      }
    } catch (e) {
      if (id === loadId.current) setData((prev) => ({ ...(prev ?? {}), error: (e as Error).message || "Couldn't load reviews." }));
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }
  useEffect(() => {
    setTexts(loadDrafts());
    void load();
  }, []);

  function setText(id: string, v: string | null) {
    setTexts((prev) => {
      const next = { ...prev };
      if (v === null) delete next[id]; else next[id] = v;
      saveDrafts(next);
      return next;
    });
  }
  function patch(id: string, p: Partial<ReviewCardData>) {
    loadId.current++; // a load already on its way would bring the old copy back
    setLoading(false);
    setData((d) => {
      if (!d?.reviews) return d;
      const next = { ...d, reviews: d.reviews.map((r) => (r.feedbackId === id ? { ...r, ...p } : r)) };
      setPageCache(CACHE_KEY, next);
      return next;
    });
  }
  const setError = (id: string, m: string | null) => setErrors((prev) => { const next = { ...prev }; if (m) next[id] = m; else delete next[id]; return next; });

  async function post(r: ReviewCardData, text: string) {
    if (busy) return;
    if (!(await confirmAction({ title: "Post this reply?", message: `"${text}"\n\nEveryone on eBay can see it. You get one reply per review, and it can't be changed or removed.`, confirmLabel: "Post reply", cancelLabel: "Keep editing" }))) return;
    setBusy(r.feedbackId);
    setNote(null);
    setError(r.feedbackId, null);
    try {
      const d = await apiFetch<{ reply?: string }>("/api/ebay/feedback/reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ feedbackId: r.feedbackId, text }) });
      patch(r.feedbackId, { replied: true, reply: d.reply ?? text, needsReply: false });
      setText(r.feedbackId, null);
      setUndo(null);
      setNote("Reply posted.");
    } catch (e) {
      setError(r.feedbackId, (e as Error).message || "The reply wasn't posted. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function noReply(r: ReviewCardData, done: boolean) {
    patch(r.feedbackId, { needsReply: !done });
    setUndo(done ? r : null);
    setNote(done ? "Marked as no reply needed." : null);
    try {
      await apiFetch("/api/ebay/feedback", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ feedbackId: r.feedbackId, done }) });
    } catch {
      patch(r.feedbackId, { needsReply: done });
      setUndo(null);
      setNote("Couldn't save that. Try again.");
    }
  }

  async function leaveAll() {
    if (!(await confirmAction({ title: `Leave positive feedback for ${data?.awaiting ?? "all"} buyer${data?.awaiting === 1 ? "" : "s"}?`, message: `Comment: "${s.buyerFeedbackText}"`, confirmLabel: "Leave feedback" }))) return;
    setBusy("leave");
    setNote(null);
    setUndo(null);
    try {
      const r = await apiFetch<{ left: number; failed: number; waiting: number }>("/api/ebay/feedback/leave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: s.buyerFeedbackText }) });
      setNote(`Left feedback for ${r.left} buyer${r.left === 1 ? "" : "s"}${r.failed ? `, ${r.failed} didn't go through` : ""}.`);
      setData((d) => (d ? { ...d, awaiting: r.waiting } : d));
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const reviews = data?.reviews;
  const lists: Record<Filter, ReviewCardData[]> = {
    needs: (reviews ?? []).filter((r) => r.needsReply),
    all: reviews ?? [],
    replied: (reviews ?? []).filter((r) => r.replied),
  };
  const current: Filter = filter ?? (lists.needs.length ? "needs" : "all");
  const list = lists[current];
  const chips: Array<{ id: Filter; label: string }> = [
    { id: "needs", label: `Needs reply (${lists.needs.length})` },
    { id: "all", label: "All" },
    { id: "replied", label: "Replied" },
  ];

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1100px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8">
      <div className="flex items-center gap-3 mb-6">
        <button type="button" onClick={() => goBack(router)} aria-label="Back" className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-medium">Reviews</h1>
          {data?.counts && (
            <p className="text-xs text-[var(--text-secondary)]">Last 90 days: {data.counts.positive} positive · {data.counts.neutral} neutral · {data.counts.negative} negative</p>
          )}
        </div>
        <button type="button" onClick={() => void load(true)} disabled={loading} aria-label="Refresh reviews" className="w-11 h-11 flex items-center justify-center rounded-lg">
          {loading ? <Loader2 className="w-4 h-4 animate-spin text-[var(--text-secondary)]" /> : <RefreshCw className="w-4 h-4 text-[var(--text-secondary)]" />}
        </button>
      </div>

      <BuyerTabs current="/feedback" />

      {data?.connect && <div className="card p-3 mb-3 text-sm">eBay isn&apos;t connected. <a className="underline" href="/settings?s=ebay">Connect eBay</a></div>}
      {data?.error && !data.connect && reviews && !loading && (
        <div className="card p-3 mb-3 text-sm" role="alert">{data.error} {data.reconnect && <a className="underline" href="/api/ebay/connect">Reconnect eBay</a>}</div>
      )}
      {data?.error && !data.connect && !reviews && !loading && (
        <>
          <LoadFailed what="reviews" message={data.error} onRetry={() => void load(true)} />
          {data.reconnect && <a className="btn btn-primary text-sm mt-3 min-h-[44px]" href="/api/ebay/connect">Reconnect eBay</a>}
        </>
      )}
      {!reviews && loading && <ListSkeleton label="Loading your reviews…" />}

      {reviews && (
        <>
          <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label="Which reviews">
            {chips.map((c) => (
              <button key={c.id} type="button" aria-pressed={current === c.id} onClick={() => { setFilter(c.id); setShown(PAGE); }} className="text-[13px] font-semibold px-3.5 min-h-[40px] rounded-full"
                style={current === c.id ? { background: "var(--accent)", color: "#fff" } : { background: "var(--glass)", border: "1px solid var(--glass-line)", color: "var(--text-secondary)" }}>{c.label}</button>
            ))}
          </div>
          {note && (
            <p className="text-sm mb-3 flex items-center gap-3" role="status">{note}
              {undo && <button type="button" className="font-semibold underline min-h-[40px]" onClick={() => void noReply(undo, false)}>Undo</button>}
            </p>
          )}
          {list.length === 0 && (
            <EmptyState icon={<MessageSquareQuote className="w-8 h-8" />}
              title={current === "needs" ? "All caught up" : current === "replied" ? "No replies yet" : "No reviews yet"}
              body={current === "needs" ? "No reviews need a reply." : current === "replied" ? "Reviews you answer show up here." : "Reviews from your buyers show up here."} />
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            {list.slice(0, shown).map((r) => (
              <ReviewCard key={r.feedbackId} review={r} text={texts[r.feedbackId]} busy={busy === r.feedbackId} error={errors[r.feedbackId]}
                onText={(t) => setText(r.feedbackId, t)} onPost={(t) => void post(r, t)} onNoReply={() => void noReply(r, true)} />
            ))}
          </div>
          {list.length > shown && <button type="button" className="btn text-sm w-full mt-3 min-h-[44px]" onClick={() => setShown((n) => n + PAGE)}>Show more ({list.length - shown})</button>}

          <details className="card p-4 mt-5" data-testid="leave-feedback">
            <summary className="flex items-center gap-2 cursor-pointer list-none min-h-[28px]">
              <Star className="w-4 h-4" /><span className="text-sm font-medium flex-1">Leave feedback for your buyers{data?.awaiting ? ` (${data.awaiting})` : ""}</span><ChevronDown className="w-4 h-4" />
            </summary>
            {data?.canLeave ? (
              <div className="flex flex-col gap-2 mt-3">
                {data.awaiting != null && (
                  <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{data.awaiting === 0 ? "Every buyer has feedback from you." : `${data.awaiting} buyer${data.awaiting === 1 ? " is" : "s are"} waiting for feedback.`}</p>
                )}
                {!!data.awaiting && (
                  <button type="button" className="btn text-sm self-start" disabled={busy === "leave"} onClick={() => void leaveAll()}>
                    {busy === "leave" ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Leave positive feedback for them
                  </button>
                )}
                <Row title="Leave it by itself" sub="Once an hour, positive feedback for buyers waiting on it. Paused with your automations." checked={s.autoBuyerFeedback} onChange={(v) => {
                  if (!v) return void save({ autoBuyerFeedback: false });
                  void confirmAction({ title: "Leave feedback by itself?", message: "Once an hour Listflow leaves positive feedback for buyers who are waiting, with your comment below. eBay only lets sellers leave positive feedback, and it can't be taken back.", confirmLabel: "Turn on" }).then((ok) => ok && save({ autoBuyerFeedback: true }));
                }} />
                <label className="text-xs">Comment
                  <input className="input w-full mt-1" maxLength={500} defaultValue={s.buyerFeedbackText} key={s.buyerFeedbackText} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== s.buyerFeedbackText) void save({ buyerFeedbackText: v }); }} />
                </label>
              </div>
            ) : (
              <div className="flex flex-col gap-2 mt-3" data-testid="feedback-permission">
                <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Reading and answering reviews works without this. To leave feedback for buyers from Listflow, eBay needs you to allow it once.</p>
                <a href="/api/ebay/connect?scopes=feedback" className="btn text-sm self-start min-h-[44px] px-4">Allow on eBay</a>
              </div>
            )}
          </details>
        </>
      )}
    </main>
  );
}
