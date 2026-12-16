"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { loadSnapshot, saveSnapshot } from "@/lib/persisted-snapshot";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Bell, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Images, Layers, Loader2, RotateCw, Send, X, XCircle } from "lucide-react";
import { cancelBatch, fetchBatches, kickJobs, publishReady, retryJob, undoAutoListJob, type JobRow } from "@/lib/jobs/client";
import { isBatchActive, progressLine } from "@/lib/jobs/summary";
import type { BatchProgress } from "@/lib/jobs/types";
import type { SessionCard } from "@/lib/batch-session";
import { closeSession, fetchSessionCards } from "@/lib/batch-session-client";
import { confirmAction } from "@/lib/confirm";
import { goBack } from "@/lib/back-nav";
import { isAutoListJob, itemsFromJobs, statusOf } from "@/lib/jobs/items";
import ReviewQueue, { type SkuSaveResult } from "@/components/ReviewQueue";
import CheckPhotosSheet from "@/components/CheckPhotosSheet";
import BatchItemsList from "@/components/BatchItemsList";
import { ebayCheckDraft } from "@/lib/ebay-check-client";
import { draftIdsToList, loadDecisions, reviewItemsFromJobs, saveDecisions, type Decisions } from "@/lib/review-queue";

const TONE: Record<string, string> = { busy: "var(--accent)", ok: "var(--success)", warn: "var(--warning-text)", bad: "var(--danger)", muted: "var(--text-secondary)" };

const LIST_SNAP = "batches-list";
const DETAIL_SNAP = "batches-last-opened";
interface ListSnap { batches: BatchProgress[]; sessions: SessionCard[] | null }
interface DetailSnap { id: string; jobs: JobRow[]; batch: BatchProgress | null }

function BatchesInner() {
  const params = useSearchParams();
  const router = useRouter();
  const [batches, setBatches] = useState<BatchProgress[]>([]);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Re-read after the permission prompt (bumped below).
  const [permVersion, setPermVersion] = useState(0);
  const notifyState = useSyncExternalStore(
    () => () => {},
    (): NotificationPermission | "unsupported" => (void permVersion, typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    () => "unsupported" as const
  );
  // No ?batch = the list of every batch (Needs work / Completed).
  const selected = params.get("batch");
  // ?session = a batch made on the photo screen, opened to its items (Dec 16).
  const sessionView = selected ? null : params.get("session");
  const current = selected ? batches.find((b) => b.batchId === selected) ?? null : null;
  // In-app batches (made on the photo screen), saved on the server.
  const [sessions, setSessions] = useState<SessionCard[] | null>(null);
  const [showDone, setShowDone] = useState(false);

  // Instant open (Sel, Dec 16: "visually as fast as possible"): the last list
  // and the last opened batch saved on this device paint right away; the
  // live load below then replaces them.
  useLayoutEffect(() => {
    const id = params.get("batch");
    const list = loadSnapshot<ListSnap>(LIST_SNAP, 3 * 86_400_000);
    const detail = id ? loadSnapshot<DetailSnap>(DETAIL_SNAP, 3 * 86_400_000) : null;
    if (!list && !(detail && detail.value.id === id)) return;
    /* eslint-disable react-hooks/set-state-in-effect -- restores the device's saved copy before first paint (localStorage can't be read during server rendering) */
    if (list?.value && Array.isArray(list.value.batches)) {
      setBatches(list.value.batches);
      if (Array.isArray(list.value.sessions)) setSessions((prev) => prev ?? list.value.sessions);
      setAvailable((prev) => prev ?? true);
    }
    if (detail && detail.value.id === id && Array.isArray(detail.value.jobs)) {
      setJobs(detail.value.jobs);
      if (detail.value.batch) setBatches((prev) => [...prev.filter((b) => b.batchId !== id), detail.value.batch!]);
      setAvailable((prev) => prev ?? true);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [params]);

  const load = useCallback(async () => {
    const id = params.get("batch");
    if (id) {
      // One batch open: read only that batch (the 7-day list isn't needed here).
      const detail = await fetchBatches(id);
      setAvailable(detail.available);
      setMessage(detail.message ?? "");
      const mine = (detail.batches ?? []).filter((b) => b.batchId === id);
      setBatches((prev) => [...prev.filter((b) => b.batchId !== id), ...mine]);
      setJobs(detail.jobs ?? []);
      if (detail.available) saveSnapshot<DetailSnap>(DETAIL_SNAP, { id, jobs: detail.jobs ?? [], batch: mine[0] ?? null }, null);
      return mine.some(isBatchActive);
    }
    const [list, cards] = await Promise.all([fetchBatches(), fetchSessionCards().catch(() => null)]);
    setAvailable(list.available);
    setMessage(list.message ?? "");
    setBatches(list.batches);
    if (cards) setSessions(cards);
    if (list.available) saveSnapshot<ListSnap>(LIST_SNAP, { batches: list.batches, sessions: cards }, null);
    return list.batches.some(isBatchActive);
  }, [params]);

  // Bumped after an action (e.g. List all Ready) so polling restarts on a batch that was idle.
  const [pollKick, setPollKick] = useState(0);
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let failures = 0;
    const loop = async () => {
      let active = false;
      try {
        active = await load();
        failures = 0;
        if (!stopped) setLoadError(null);
      } catch (e) {
        // One failed check no longer freezes progress: keep checking, a bit slower.
        failures += 1;
        if (!stopped) setLoadError((e as Error).message || "Couldn't load your batches right now.");
        active = failures < 20;
      }
      if (!stopped && active) timer = window.setTimeout(loop, failures ? 10_000 : 5000);
    };
    // The sweep runs alongside the first load, not before it (it used to hold
    // the whole screen back by a round trip).
    void loop();
    void kickJobs();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [load, pollKick]);

  const items = itemsFromJobs(jobs);
  const group = jobs.find((j) => j.kind === "group" && j.status === "dead") ?? jobs.find((j) => j.kind === "group");
  // A long stretch with no SKU photo is split by look on the server (Dec 14).
  const lookSplitting = jobs.filter((j) => j.kind === "group" && j.item_key !== "batch" && (j.status === "queued" || j.status === "running")).length;
  // Review queue: decisions (approve / hold back) per batch, kept on this
  // device. "List all Ready" = server-Ready items not held back + approved.
  const [skus, setSkus] = useState<Record<string, string | null>>({});
  const reviewItems = reviewItemsFromJobs(jobs).map((it) => (it.draftId in skus ? { ...it, sku: skus[it.draftId] } : it));
  const [reviewOpen, setReviewOpen] = useState(false);
  // Check photos (Dec 15): move photos between the batch's items before listing.
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  // Back from the editor (?review=<draftId>): reopen the review on that item.
  const reviewParam = params.get("review");
  const [startAt, setStartAt] = useState<string | null>(null);
  const [reopened, setReopened] = useState<string | null>(null);
  if (reviewParam && reopened !== reviewParam && reviewItems.length > 0) {
    setReopened(reviewParam);
    setStartAt(reviewItems.some((i) => i.draftId === reviewParam) ? reviewParam : null);
    setReviewOpen(true);
  }
  // The SKU shown on each review card comes from the draft itself, so a fix
  // made in the editor shows when you come back.
  const missingSkuIds = reviewOpen ? reviewItems.filter((i) => !(i.draftId in skus)).map((i) => i.draftId).join(",") : "";
  useEffect(() => {
    if (!missingSkuIds) return;
    let stopped = false;
    const ids = missingSkuIds.split(",");
    void (async () => {
      for (let k = 0; k < ids.length && !stopped; k += 4) {
        const got = await Promise.all(ids.slice(k, k + 4).map(async (id) => {
          try {
            const r = await fetch(`/api/drafts/${id}`);
            if (!r.ok) return [id, null] as const;
            const j = (await r.json()) as { draft?: { custom_sku?: string | null } };
            return [id, j.draft?.custom_sku ?? null] as const;
          } catch { return [id, null] as const; }
        }));
        if (!stopped) setSkus((p) => ({ ...p, ...Object.fromEntries(got) }));
      }
    })();
    return () => { stopped = true; };
  }, [missingSkuIds]);
  const saveSku = async (draftId: string, sku: string, take?: boolean): Promise<SkuSaveResult> => {
    try {
      const res = await fetch(`/api/drafts/${draftId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customSku: sku || null, ...(take && { takeSku: true }) }) });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string; skuHolder?: { canTake?: boolean } | null };
        const msg = j.error || "Couldn't save the SKU.";
        return j.skuHolder?.canTake && !take ? { error: msg, canTake: true } : msg;
      }
      setSkus((p) => ({ ...p, [draftId]: sku || null }));
      return null;
    } catch {
      return "Couldn't save the SKU — check your connection.";
    }
  };
  const closeReview = () => {
    setReviewOpen(false);
    setStartAt(null);
    if (reviewParam && current) router.replace(`/batches?batch=${current.batchId}`);
  };
  const [decisionsFor, setDecisionsFor] = useState<{ batchId: string | null; d: Decisions }>({ batchId: null, d: {} });
  if (current && decisionsFor.batchId !== current.batchId) setDecisionsFor({ batchId: current.batchId, d: loadDecisions(current.batchId) });
  const decisions = decisionsFor.d;
  const readyIds = draftIdsToList(reviewItems, decisions);
  const decide = (draftId: string, d: "approve" | "hold" | null) => {
    if (!current) return;
    setDecisionsFor((prev) => {
      const next = { ...prev.d };
      if (d) next[draftId] = d;
      else delete next[draftId];
      saveDecisions(current.batchId, next);
      return { batchId: current.batchId, d: next };
    });
  };
  const savePrice = async (draftId: string, price: number, floor: number | null): Promise<string | null> => {
    try {
      const res = await fetch(`/api/drafts/${draftId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suggestedPrice: price, bestOfferFloor: floor }) });
      if (!res.ok) return ((await res.json().catch(() => ({}))) as { error?: string }).error || "Couldn't save the price.";
      return null;
    } catch {
      return "Couldn't save the price — check your connection.";
    }
  };

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      window.dispatchEvent(new Event("listflow:jobs-started"));
      // Restart polling (the batch may have been idle): it keeps going while anything runs.
      setPollKick((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => goBack(router)} className="w-11 h-11 -ml-2 flex items-center justify-center" aria-label="Back"><ArrowLeft className="w-5 h-5" /></button>
        <h1 className="text-xl font-bold">Batches</h1>
        {(selected || sessionView) && (
          <button type="button" className="btn text-xs ml-auto" onClick={() => router.replace("/batches")}>All batches</button>
        )}
      </div>

      {loadError && (
        <div className="card p-4 text-sm flex items-center gap-3" role="alert">
          <span className="flex-1">{loadError} It keeps trying by itself.</span>
          <button type="button" className="btn text-xs px-3 py-1.5" onClick={() => setPollKick((k) => k + 1)}>Retry</button>
        </div>
      )}
      {available === false && <div className="card p-4 text-sm">{message || "Background processing isn't switched on yet."}</div>}
      {available === null && !loadError && <Loader2 className="w-5 h-5 animate-spin" />}

      {sessionView && (
        <div className="flex flex-col gap-3">
          {(() => {
            const s = sessions?.find((x) => x.id === sessionView);
            return s ? <div className="card p-4 font-semibold flex items-center gap-2"><CheckCircle2 className="w-4 h-4" style={{ color: "var(--success)" }} />{when(s.createdAt)} · {s.line}</div> : null;
          })()}
          <BatchItemsList sessionId={sessionView} from={`/batches?session=${sessionView}`} />
        </div>
      )}

      {!selected && !sessionView && (
        <BatchList
          batches={batches}
          sessions={sessions}
          loading={available === null || sessions === null}
          showDone={showDone}
          onToggleDone={() => setShowDone((v) => !v)}
          onRemove={async (id) => {
            if (!(await confirmAction({ title: "Take this batch off the list?", message: "Drafts it already made stay in Drafts. Items not made into drafts yet won't be finished.", confirmLabel: "Take it off", destructive: true }))) return;
            closeSession(id, { hide: true });
            setSessions((prev) => (prev ?? []).filter((x) => x.id !== id));
          }}
        />
      )}

      {current && (
        <div className="card p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 font-semibold">
            {isBatchActive(current) ? <Loader2 className="w-4 h-4 animate-spin" style={{ color: "var(--accent)" }} /> : <CheckCircle2 className="w-4 h-4" style={{ color: "var(--success)" }} />}
            {progressLine(current)}
          </div>
          {isBatchActive(current) && (
            <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
              You can close the app — we&apos;ll keep working. Drafts appear here and in Drafts as they finish.
            </p>
          )}
          {lookSplitting > 0 && <p className="text-sm" style={{ color: "var(--text-secondary)" }}>Splitting {lookSplitting === 1 ? "a long stretch" : `${lookSplitting} long stretches`} with no SKU photo into items by look…</p>}
          {group?.status === "dead" && (
            <div className="flex items-start gap-2">
              <p className="text-sm flex-1" style={{ color: "var(--danger)" }}>Grouping stopped. {plainGroupError(group.error)}</p>
              <button type="button" className="btn text-xs" disabled={!!busy} onClick={() => void run(`retry-${group.id}`, () => retryJob(group.id))}>
                <RotateCw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary text-sm"
              disabled={!readyIds.length || !!busy}
              onClick={async () => {
                if (!(await confirmAction({ title: `List ${readyIds.length} Ready item${readyIds.length === 1 ? "" : "s"} on eBay?`, message: "They'll be published in the background, even if you close the app.", confirmLabel: "List them" }))) return;
                void run("publish", () => publishReady(current.batchId, readyIds));
              }}
            >
              {busy === "publish" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} List all Ready ({readyIds.length})
            </button>
            <button type="button" className="btn text-sm" disabled={!reviewItems.length || !!busy} onClick={() => setReviewOpen(true)}>
              <Layers className="w-4 h-4" /> Review one by one ({reviewItems.length})
            </button>
            <button type="button" className="btn text-sm" disabled={!reviewItems.length || !!busy} onClick={() => setCheckOpen(true)} data-testid="check-photos">
              <Images className="w-4 h-4" /> Check photos
            </button>
            {notifyState === "default" && (
              <button type="button" className="btn text-sm" onClick={async () => {
                  await Notification.requestPermission();
                  setPermVersion((v) => v + 1);
                }}>
                <Bell className="w-4 h-4" /> Notify me when done
              </button>
            )}
            {isBatchActive(current) && (
              <button
                type="button"
                className="btn text-sm"
                disabled={!!busy}
                onClick={async () => {
                  if (!(await confirmAction({ title: "Stop this batch?", message: "Items not started yet are canceled. Items already being worked on finish.", confirmLabel: "Stop", destructive: true }))) return;
                  void run("cancel", () => cancelBatch(current.batchId));
                }}
              >
                <XCircle className="w-4 h-4" /> Stop
              </button>
            )}
          </div>
          {notifyState === "denied" && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Notifications are blocked for this site in your browser settings.</p>}
          {error && <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
          {checkNote && <p className="text-sm" style={{ color: "var(--success)" }} role="status">{checkNote}</p>}
        </div>
      )}

      {current && (
        <CheckPhotosSheet
          open={checkOpen}
          batchId={current.batchId}
          onClose={() => setCheckOpen(false)}
          onSaved={(m) => {
            setCheckNote(m);
            setSkus({});
            window.dispatchEvent(new Event("listflow:jobs-started"));
            setPollKick((k) => k + 1);
          }}
        />
      )}

      {current && (
        <ReviewQueue
          open={reviewOpen}
          checkWithEbay={ebayCheckDraft}
          items={reviewItems}
          decisions={decisions}
          onDecide={decide}
          onSavePrice={savePrice}
          onSaveSku={saveSku}
          startAt={startAt}
          editHref={(id) => `/drafts/${id}?from=${encodeURIComponent(`/batches?batch=${current.batchId}&review=${id}`)}`}
          listing={busy === "publish"}
          onListAll={async (ids, scheduleAt) => {
            if (!scheduleAt && !(await confirmAction({ title: `List ${ids.length} item${ids.length === 1 ? "" : "s"} on eBay?`, message: "They'll be published in the background, even if you close the app.", confirmLabel: "List them" }))) return;
            closeReview();
            void run("publish", () => publishReady(current.batchId, ids, scheduleAt ? { scheduleAt } : {}));
          }}
          onClose={closeReview}
        />
      )}

      {/* A batch with no analysis on the server (a listing run, or one made on
          the photo screen): its items straight from the drafts, in SKU order. */}
      {selected && current && current.byKind.analyze.total === 0 && <BatchItemsList batchId={selected} from={`/batches?batch=${selected}`} />}

      {selected && <ul className="flex flex-col gap-2">
        {items.map((it) => {
          const s = statusOf(it);
          const a = it.analyze;
          const failed = it.publish?.status === "dead" ? it.publish : a.status === "dead" ? a : null;
          return (
            <li key={a.id} className="card p-3 flex gap-3 items-center">
              {a.result?.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element -- storage URL, already sized
                <img src={a.result.thumbnail} alt="" loading="lazy" decoding="async" className="w-14 h-14 rounded-lg object-cover shrink-0" />
              ) : (
                <div className="w-14 h-14 rounded-lg shrink-0" style={{ background: "var(--glass)" }} />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{a.result?.title || `Item ${a.item_key}`}</p>
                <p className="text-xs" style={{ color: TONE[s.tone] }}>
                  {s.label}
                  {a.draft_id && !it.publish && decisions[a.draft_id] ? <span style={{ color: "var(--text-secondary)" }}> · {decisions[a.draft_id] === "approve" ? "approved" : "held back"}</span> : null}
                  {typeof a.result?.price === "number" ? <span style={{ color: "var(--text-secondary)" }}> · ${a.result.price}</span> : null}
                </p>
                {failed?.error && <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>{failed.error}</p>}
                {s.tone === "warn" && a.result?.reasons?.length ? <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>{a.result.reasons.join(" · ")}</p> : null}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {failed && (
                  <button type="button" className="btn text-xs" disabled={!!busy} onClick={() => void run(`retry-${failed.id}`, () => retryJob(failed.id))} aria-label="Retry">
                    <RotateCw className="w-3.5 h-3.5" /> Retry
                  </button>
                )}
                {it.publish && isAutoListJob(it.publish) && it.publish.status === "queued" && (
                  <button type="button" className="btn text-xs" disabled={!!busy} onClick={() => void run(`undo-${it.publish!.id}`, () => undoAutoListJob(it.publish!.id))} aria-label="Undo auto-list">
                    Undo
                  </button>
                )}
                {it.publish?.result?.url && (
                  <a href={it.publish.result.url} target="_blank" rel="noreferrer" className="btn text-xs" aria-label="View on eBay"><ExternalLink className="w-3.5 h-3.5" /></a>
                )}
                {a.draft_id && <Link href={`/drafts/${a.draft_id}`} className="btn text-xs">Open</Link>}
              </div>
            </li>
          );
        })}
      </ul>}
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        Notifications: work on desktop browsers and Android. On iPhone they only work if Listflow is added to the Home Screen, and only while it&apos;s open — the batch itself keeps running either way.
      </p>
    </div>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

type Entry =
  | { kind: "session"; at: string; s: SessionCard }
  | { kind: "server"; at: string; b: BatchProgress };

function serverLine(b: BatchProgress): string {
  const base = progressLine(b);
  return b.toList && !isBatchActive(b) ? `${b.toList} to list · ${base}` : base;
}

function EntryRow({ e, onRemove }: { e: Entry; onRemove: (id: string) => void }) {
  const [imgOk, setImgOk] = useState(true);
  if (e.kind === "server") {
    const b = e.b;
    return (
      <li>
        <Link href={`/batches?batch=${b.batchId}`} className="card p-3 flex gap-3 items-center" data-testid="batch-row">
          <div className="w-12 h-12 rounded-lg shrink-0 flex items-center justify-center" style={{ background: "var(--glass)" }}>
            {isBatchActive(b) ? <Loader2 className="w-5 h-5 animate-spin" style={{ color: "var(--accent)" }} /> : <Layers className="w-5 h-5" style={{ color: "var(--accent)" }} />}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold">{when(b.createdAt)} · {b.byKind.analyze.total === 0 && b.byKind.publish.total > 0 ? "Listing run · " : ""}{b.byKind.analyze.total || b.total} item{(b.byKind.analyze.total || b.total) === 1 ? "" : "s"}</p>
            <p className="text-xs truncate" style={{ color: "var(--text-secondary)" }}>{serverLine(b)}</p>
          </div>
          <ChevronRight className="w-4 h-4 shrink-0" />
        </Link>
      </li>
    );
  }
  const s = e.s;
  // Still on the photo screen = continue there; closed or finished = its item list.
  const open = s.status === "needs" && !s.closed;
  const needs = s.status === "needs";
  const inner = (
    <>
      {s.cover && imgOk && open ? (
        // eslint-disable-next-line @next/next/no-img-element -- the seller's own photo, small
        <img src={s.cover} alt="" loading="lazy" decoding="async" onError={() => setImgOk(false)} className="w-12 h-12 rounded-lg object-cover shrink-0" />
      ) : (
        <div className="w-12 h-12 rounded-lg shrink-0 flex items-center justify-center" style={{ background: "var(--glass)" }}>
          {needs ? <Layers className="w-5 h-5" style={{ color: "var(--accent)" }} /> : <CheckCircle2 className="w-5 h-5" style={{ color: "var(--success)" }} />}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold">{when(s.createdAt)} · {s.itemCount ? `${s.itemCount} item${s.itemCount === 1 ? "" : "s"}` : `${s.photoCount} photo${s.photoCount === 1 ? "" : "s"}`}</p>
        <p className="text-xs truncate" style={{ color: needs ? "var(--warning-text)" : "var(--text-secondary)" }}>{s.line}</p>
      </div>
    </>
  );
  return (
    <li className="flex items-stretch gap-1">
      {open ? (
        <Link href={`/batch-upload?session=${s.id}`} className="card p-3 flex gap-3 items-center flex-1 min-w-0" data-testid="session-row">
          {inner}
          <ChevronRight className="w-4 h-4 shrink-0" />
        </Link>
      ) : (
        <Link href={`/batches?session=${s.id}`} className="card p-3 flex gap-3 items-center flex-1 min-w-0" data-testid="session-row">
          {inner}
          <ChevronRight className="w-4 h-4 shrink-0" />
        </Link>
      )}
      <button type="button" className="btn px-2" aria-label="Take off the list" onClick={() => onRemove(s.id)}><X className="w-4 h-4" /></button>
    </li>
  );
}

function BatchList({ batches, sessions, loading, showDone, onToggleDone, onRemove }: {
  batches: BatchProgress[];
  sessions: SessionCard[] | null;
  loading: boolean;
  showDone: boolean;
  onToggleDone: () => void;
  onRemove: (id: string) => void;
}) {
  const all: Entry[] = [
    // Last worked on first (Sel, Dec 16).
    ...(sessions ?? []).filter((s) => s.status !== "server").map((s): Entry => ({ kind: "session", at: s.updatedAt || s.createdAt, s })),
    ...batches.map((b): Entry => ({ kind: "server", at: b.lastAt ?? b.createdAt, b })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const needs = all.filter((e) => (e.kind === "session" ? e.s.status === "needs" : e.b.needsWork !== false));
  const done = all.filter((e) => !needs.includes(e));
  if (loading && all.length === 0) return <Loader2 className="w-5 h-5 animate-spin" />;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">Needs work {needs.length ? `(${needs.length})` : ""}</h2>
      {needs.length === 0 ? (
        <div className="card p-4 text-sm">Nothing waiting. Every batch from the last few days is listed or done.</div>
      ) : (
        <ul className="flex flex-col gap-2">{needs.map((e) => <EntryRow key={e.kind === "server" ? e.b.batchId : e.s.id} e={e} onRemove={onRemove} />)}</ul>
      )}
      {done.length > 0 && (
        <>
          <button type="button" className="flex items-center gap-1 text-sm font-semibold self-start min-h-[44px]" onClick={onToggleDone} aria-expanded={showDone} data-testid="completed-toggle">
            {showDone ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} Completed ({done.length})
          </button>
          {showDone && <ul className="flex flex-col gap-2">{done.map((e) => <EntryRow key={e.kind === "server" ? e.b.batchId : e.s.id} e={e} onRemove={onRemove} />)}</ul>}
        </>
      )}
    </div>
  );
}

export default function BatchesPage() {
  return (
    <Suspense fallback={null}>
      <BatchesInner />
    </Suspense>
  );
}

/** The server's raw error (often an OpenAI message) in plain words. */
function plainGroupError(error: unknown): string {
  const m = typeof error === "string" ? error : "";
  if (/download|no data|invalid image|image_url/i.test(m)) return "One of the photos couldn't be read. Tap Retry; if it stops again, re-add that photo from your camera roll.";
  if (/credit|quota|billing/i.test(m)) return "The AI is out of credit. Add credit, then tap Retry.";
  if (/rate|429|too many/i.test(m)) return "The AI is busy. Tap Retry in a minute.";
  return "Tap Retry. If it stops again, tell me and I'll look.";
}
