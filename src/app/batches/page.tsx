"use client";

import { confirmSkuIfLive } from "@/lib/sku-confirm-client";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { loadSnapshot, saveSnapshot } from "@/lib/persisted-snapshot";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Bell, Check, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Images, Layers, Loader2, RotateCw, Send, Trash2, X, XCircle } from "lucide-react";
import { cancelBatch, fetchBatches, kickJobs, publishReady, retryJob, undoAutoListJob, type JobRow } from "@/lib/jobs/client";
import { isBatchActive, progressLine } from "@/lib/jobs/summary";
import type { BatchProgress } from "@/lib/jobs/types";
import { removeBatch } from "@/lib/batch-session-client";
import { leftBatch } from "@/lib/left-batch";
import type { BatchRow } from "@/lib/batch-rows";
import { confirmAction } from "@/lib/confirm";
import { Z } from "@/lib/z-layers";
import { goBack } from "@/lib/back-nav";
import { isAutoListJob, itemsFromJobs, statusOf } from "@/lib/jobs/items";
import ReviewQueue, { type SkuSaveResult } from "@/components/ReviewQueue";
import CheckPhotosSheet from "@/components/CheckPhotosSheet";
import BatchItemsList from "@/components/BatchItemsList";
import { ebayCheckDraft } from "@/lib/ebay-check-client";
import { applyQuickFacts, sizeChoices, type QuickFacts } from "@/lib/quick-facts";
import { draftPatchFor, factsOfDraft, type DraftFactsRow, type ReviewFacts } from "@/lib/review-facts";
import type { AspectDef } from "@/lib/item-specifics";
import { draftIdsToList, loadDecisions, reviewItemsFromJobs, saveDecisions, type Decisions } from "@/lib/review-queue";

const TONE: Record<string, string> = { busy: "var(--accent)", ok: "var(--success)", warn: "var(--warning-text)", bad: "var(--danger)", muted: "var(--text-secondary)" };

// v2 (Dec 16): rows built from the drafts (src/lib/batch-rows.ts).
const LIST_SNAP = "batches-overview";
const DETAIL_SNAP = "batches-last-opened";
interface ListSnap { rows: BatchRow[] }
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
  // ?run=a,b = a batch rebuilt from its listing runs (its phone copy is gone).
  const runView = selected || sessionView ? null : params.get("run");
  const current = selected ? batches.find((b) => b.batchId === selected) ?? null : null;
  // The list: one row per photo batch, numbers from what its drafts are now.
  const [rows, setRows] = useState<BatchRow[] | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [showNotStarted, setShowNotStarted] = useState(false);
  // The open batch's row (same words as on the list).
  const openRow = rows?.find((r) => (selected && r.batchIds.includes(selected)) || (sessionView && r.sessionId === sessionView) || (runView && r.batchIds.join(",") === runView)) ?? null;

  // Instant open (Sel, Dec 16: "visually as fast as possible"): the last list
  // and the last opened batch saved on this device paint right away; the
  // live load below then replaces them.
  useLayoutEffect(() => {
    const id = params.get("batch");
    const list = loadSnapshot<ListSnap>(LIST_SNAP, 3 * 86_400_000);
    const detail = id ? loadSnapshot<DetailSnap>(DETAIL_SNAP, 3 * 86_400_000) : null;
    if (!list && !(detail && detail.value.id === id)) return;
    /* eslint-disable react-hooks/set-state-in-effect -- restores the device's saved copy before first paint (localStorage can't be read during server rendering) */
    if (list?.value && Array.isArray(list.value.rows)) {
      setRows((prev) => prev ?? list.value.rows);
      setCheckedAt((prev) => prev ?? list.savedAt ?? null);
      if (!id) setAvailable((prev) => prev ?? true);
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
    const res = await fetch("/api/batches/overview", { cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as { rows?: BatchRow[]; error?: string };
    if (!res.ok || !Array.isArray(j.rows)) throw new Error(j.error || "Couldn't load your batches right now.");
    setAvailable(true);
    setRows(j.rows);
    setCheckedAt(Date.now());
    saveSnapshot<ListSnap>(LIST_SNAP, { rows: j.rows }, null);
    return j.rows.some((r) => r.running || r.listing > 0);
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
  const [titles, setTitles] = useState<Record<string, string>>({});
  // Brand, size, condition, flaws, measurements and photos, from the draft itself.
  const [facts, setFacts] = useState<Record<string, ReviewFacts>>({});
  // eBay's fields for each item's category, as the AI read left them.
  const defsFor = useMemo(() => new Map(jobs.flatMap((j) => {
    const defs = (j.result?.card?.analysis as { aspectDefs?: AspectDef[] } | undefined)?.aspectDefs;
    return j.draft_id && Array.isArray(defs) ? [[j.draft_id, defs] as const] : [];
  })), [jobs]);
  const reviewItems = reviewItemsFromJobs(jobs).map((it) => {
    const x = { ...it, ...facts[it.draftId], ...(it.draftId in skus ? { sku: skus[it.draftId] } : {}), ...(defsFor.has(it.draftId) ? { sizeOptions: sizeChoices(defsFor.get(it.draftId)) } : {}) };
    return titles[it.draftId] ? { ...x, title: titles[it.draftId] } : x;
  });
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
            const j = (await r.json()) as { draft?: DraftFactsRow & { custom_sku?: string | null } };
            if (j.draft && !stopped) { const f = factsOfDraft(j.draft); setFacts((p) => ({ ...p, [id]: f })); }
            return [id, j.draft?.custom_sku ?? null] as const;
          } catch { return [id, null] as const; }
        }));
        if (!stopped) setSkus((p) => ({ ...p, ...Object.fromEntries(got) }));
      }
    })();
    return () => { stopped = true; };
  }, [missingSkuIds]);
  const saveSku = async (draftId: string, sku: string, take?: boolean): Promise<SkuSaveResult> => {
    // Sel: a SKU already on another live eBay listing asks first.
    const ans = sku ? await confirmSkuIfLive(sku, draftId) : "ok";
    if (ans === "change") return `SKU ${sku} is on another live listing. Type the right one.`;
    try {
      const res = await fetch(`/api/drafts/${draftId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customSku: sku || null, ...(take && { takeSku: true }), ...(ans === "accepted" && { skuLiveOk: sku }) }) });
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
  const saveTitle = async (draftId: string, title: string): Promise<string | null> => {
    try {
      const res = await fetch(`/api/drafts/${draftId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }), keepalive: true });
      if (!res.ok) return ((await res.json().catch(() => ({}))) as { error?: string }).error || "Couldn't save the title.";
      setTitles((p) => ({ ...p, [draftId]: title }));
      return null;
    } catch {
      return "Couldn't save the title — check your connection.";
    }
  };
  const saveFacts = async (draftId: string, patch: QuickFacts): Promise<string | null> => {
    try {
      // Read it fresh, change it, and save only if nothing else changed it meanwhile.
      const cur = await fetch(`/api/drafts/${draftId}`, { cache: "no-store" });
      const d = ((await cur.json().catch(() => ({}))) as { draft?: DraftFactsRow }).draft;
      if (!cur.ok || !d) return "Couldn't open this draft. Try again.";
      const next = applyQuickFacts({ brand: d.brand, size: d.size, condition: d.condition, title: d.title ?? "", aspects: d.item_specifics?.aspects ?? {} }, patch, defsFor.get(draftId));
      if ("error" in next) return next.error;
      const body = draftPatchFor(d, next);
      const res = await fetch(`/api/drafts/${draftId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) return ((await res.json().catch(() => ({}))) as { error?: string }).error || "Couldn't save that.";
      setFacts((p) => ({ ...p, [draftId]: { ...p[draftId], brand: next.brand, size: next.size, condition: next.condition } }));
      if (next.title !== (d.title ?? "")) setTitles((p) => ({ ...p, [draftId]: next.title }));
      return null;
    } catch {
      return "Couldn't save that — check your connection.";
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

  // Remove batches from the list (Sel, Dec 18). Drafts and eBay listings stay
  // unless the seller ticked "also move the unlisted drafts to the trash".
  const [undo, setUndo] = useState<{ keys: string[]; trashed: string[]; text: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 10_000);
    return () => window.clearTimeout(t);
  }, [undo]);
  const markHidden = (keys: string[], hidden: boolean) =>
    setRows((prev) => {
      const next = (prev ?? []).map((r) => (keys.includes(r.key) ? { ...r, hidden } : r));
      saveSnapshot<ListSnap>(LIST_SNAP, { rows: next }, null);
      return next;
    });
  async function removeRows(picked: BatchRow[], trashDrafts: boolean): Promise<boolean> {
    setError(null);
    const keys = picked.map((r) => r.key);
    try {
      const res = await fetch("/api/batches/hide", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keys, trashDrafts }) });
      const j = (await res.json().catch(() => ({}))) as { removed?: string[]; trashed?: string[]; error?: string };
      if (!res.ok) { setError(j.error || "Couldn't remove the batches right now."); return false; }
      const removed = j.removed ?? keys;
      const trashed = j.trashed ?? [];
      // No "batch ready to review" reminders for a batch taken off the list.
      for (const r of picked) if (r.sessionId && removed.includes(r.key)) leftBatch.drop(r.sessionId);
      markHidden(removed, true);
      const n = removed.length;
      setUndo({ keys: removed, trashed, text: `Removed ${n} batch${n === 1 ? "" : "es"}${trashed.length ? ` and moved ${trashed.length} draft${trashed.length === 1 ? "" : "s"} to the trash` : ""}.` });
      setPollKick((k) => k + 1);
      return true;
    } catch {
      setError("Couldn't remove the batches — check your connection.");
      return false;
    }
  }
  async function putBack(keys: string[], trashed: string[] = []) {
    setError(null);
    setUndo(null);
    markHidden(keys, false);
    try {
      if (trashed.length) await fetch("/api/drafts/trash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: trashed }) });
      const res = await fetch("/api/batches/hide", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keys }) });
      if (!res.ok) throw new Error();
    } catch {
      markHidden(keys, true);
      setError("Couldn't put the batch back — check your connection.");
    }
    setPollKick((k) => k + 1);
  }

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
          <button type="button" className="btn text-sm ml-auto" onClick={() => router.replace("/batches")}>All batches</button>
        )}
      </div>

      {loadError && (
        <div className="card p-4 text-sm flex items-center gap-3" role="alert">
          <span className="flex-1">{loadError} It keeps trying by itself.</span>
          <button type="button" className="btn text-sm px-3 py-1.5" onClick={() => setPollKick((k) => k + 1)}>Retry</button>
        </div>
      )}
      {available === false && <div className="card p-4 text-sm">{message || "Background processing isn't switched on yet."}</div>}
      {available === null && !loadError && <Loader2 className="w-5 h-5 animate-spin" />}

      {sessionView && (
        <div className="flex flex-col gap-3">
          {openRow && <RowHeading r={openRow} />}
          <BatchItemsList sessionId={sessionView} from={`/batches?session=${sessionView}`} />
        </div>
      )}

      {runView && (
        <div className="flex flex-col gap-3">
          {openRow && <RowHeading r={openRow} />}
          <BatchItemsList batchId={runView} from={`/batches?run=${runView}`} />
        </div>
      )}

      {!selected && !sessionView && !runView && (
        <BatchList
          rows={rows}
          checkedAt={checkedAt}
          showDone={showDone}
          onToggleDone={() => setShowDone((v) => !v)}
          showNotStarted={showNotStarted}
          onToggleNotStarted={() => setShowNotStarted((v) => !v)}
          onRemove={async (id) => {
            if (!(await confirmAction({ title: "Take this batch off the list?", message: "Drafts it already made stay in Drafts. Items not made into drafts yet won't be finished.", confirmLabel: "Take it off", destructive: true }))) return;
            void removeBatch(id);
            setRows((prev) => (prev ?? []).filter((x) => x.sessionId !== id));
          }}
          onRemoveRows={removeRows}
          onPutBack={(r) => void putBack([r.key])}
        />
      )}
      {!selected && !sessionView && !runView && error && <p className="text-sm" role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
      {undo && (
        <div
          className="fixed left-3 right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto max-w-md card p-3 flex items-center gap-3 text-sm"
          style={{ zIndex: Z.toast, boxShadow: "0 6px 24px rgba(0,0,0,0.25)" }}
          role="status"
          data-testid="batches-undo"
        >
          <span className="flex-1">{undo.text}</span>
          <button type="button" className="btn text-sm px-3 min-h-[40px]" onClick={() => void putBack(undo.keys, undo.trashed)}>Undo</button>
        </div>
      )}

      {current && (
        <div className="card p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 font-semibold">
            {isBatchActive(current) ? <Loader2 className="w-4 h-4 animate-spin" style={{ color: "var(--accent-text)" }} /> : <CheckCircle2 className="w-4 h-4" style={{ color: "var(--success)" }} />}
            {/* Same words as the list once it's finished (Dec 16: counts must agree). */}
            {!isBatchActive(current) && openRow ? `${openRow.skuRange ? `${openRow.skuRange} · ` : ""}${openRow.line}` : progressLine(current)}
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
              <button type="button" className="btn text-sm" disabled={!!busy} onClick={() => void run(`retry-${group.id}`, () => retryJob(group.id))}>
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
          onSaveTitle={saveTitle}
          onSaveFacts={saveFacts}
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
      {/* Finished batches too: the drafts are the truth (a listing that failed
          once and went up later shows as listed, deleted items drop out). */}
      {selected && current && (current.byKind.analyze.total === 0 || (openRow?.section === "done" && !isBatchActive(current))) && <BatchItemsList batchId={selected} from={`/batches?batch=${selected}`} />}

      {selected && !(current && openRow?.section === "done" && !isBatchActive(current)) && <ul className="flex flex-col gap-2">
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
                  <button type="button" className="btn text-sm" disabled={!!busy} onClick={() => void run(`retry-${failed.id}`, () => retryJob(failed.id))} aria-label="Retry">
                    <RotateCw className="w-3.5 h-3.5" /> Retry
                  </button>
                )}
                {it.publish && isAutoListJob(it.publish) && it.publish.status === "queued" && (
                  <button type="button" className="btn text-sm" disabled={!!busy} onClick={() => void run(`undo-${it.publish!.id}`, () => undoAutoListJob(it.publish!.id))} aria-label="Undo auto-list">
                    Undo
                  </button>
                )}
                {it.publish?.result?.url && (
                  <a href={it.publish.result.url} target="_blank" rel="noreferrer" className="btn text-sm" aria-label="View on eBay"><ExternalLink className="w-3.5 h-3.5" /></a>
                )}
                {a.draft_id && <Link href={`/drafts/${a.draft_id}`} className="btn text-sm">Open</Link>}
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

function RowHeading({ r }: { r: BatchRow }) {
  return (
    <div className="card p-4 flex flex-col gap-1">
      <p className="font-semibold flex items-center gap-2">
        {r.section === "done" ? <CheckCircle2 className="w-4 h-4" style={{ color: "var(--success)" }} /> : <Layers className="w-4 h-4" style={{ color: "var(--accent-text)" }} />}
        {rowTitle(r)}
      </p>
      <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{r.line}</p>
    </div>
  );
}

/** "SKU 1778-1787 · Dec 15" (date alone when no item has a SKU yet). */
function rowTitle(r: BatchRow): string {
  const day = new Date(r.createdAt).toLocaleDateString([], { month: "short", day: "numeric" });
  if (r.section === "notStarted") return `${when(r.createdAt)} · not started`;
  return r.skuRange ? `${r.skuRange} · ${day}` : `${when(r.createdAt)} · ${r.items} item${r.items === 1 ? "" : "s"}`;
}

function Row({ r, onRemove, selecting, picked, onPick, onPutBack }: {
  r: BatchRow;
  onRemove: (id: string) => void;
  selecting?: boolean;
  picked?: boolean;
  onPick?: (key: string) => void;
  onPutBack?: (r: BatchRow) => void;
}) {
  const [imgOk, setImgOk] = useState(true);
  const tone = r.section === "needs" && !r.hidden ? "var(--warning-text)" : "var(--text-secondary)";
  const working = r.running || r.listing > 0;
  // Still on the photo screen: the ✕ stops its uploads; Select is for lists of items.
  const onPhotoScreen = r.section === "notStarted" || r.unmade > 0;
  const locked = working || onPhotoScreen;
  const inner = (
    <>
      {selecting && (
        <span
          className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center"
          style={{ border: `2px solid ${picked ? "var(--accent)" : "var(--glass-line, var(--border))"}`, background: picked ? "var(--accent)" : "transparent", opacity: locked ? 0.4 : 1 }}
          aria-hidden
        >
          {picked && <Check className="w-4 h-4" style={{ color: "#fff" }} />}
        </span>
      )}
      {r.cover && imgOk ? (
        // eslint-disable-next-line @next/next/no-img-element -- the seller's own photo, small
        <img src={r.cover} alt="" loading="lazy" decoding="async" onError={() => setImgOk(false)} className="w-12 h-12 rounded-lg object-cover shrink-0" />
      ) : (
        <div className="w-12 h-12 rounded-lg shrink-0 flex items-center justify-center" style={{ background: "var(--glass)" }}>
          {working ? <Loader2 className="w-5 h-5 animate-spin" style={{ color: "var(--accent-text)" }} /> : r.section === "done" ? <CheckCircle2 className="w-5 h-5" style={{ color: "var(--success)" }} /> : <Layers className="w-5 h-5" style={{ color: "var(--accent-text)" }} />}
        </div>
      )}
      <div className="flex-1 min-w-0 text-left">
        <p className="text-sm font-semibold truncate">{rowTitle(r)}</p>
        <p className="text-xs" style={{ color: tone }}>{selecting && working ? "Still working, can't be removed yet" : selecting && onPhotoScreen ? "Still on the photo screen. Use ✕ to stop it instead." : r.line}</p>
      </div>
      {!selecting && !r.hidden && <ChevronRight className="w-4 h-4 shrink-0" />}
    </>
  );
  if (selecting) {
    return (
      <li>
        <button
          type="button"
          className="card p-3 flex gap-3 items-center w-full min-w-0"
          style={picked ? { outline: "2px solid var(--accent)", outlineOffset: -2 } : undefined}
          disabled={locked}
          aria-pressed={!!picked}
          onClick={() => onPick?.(r.key)}
          data-testid="batch-row-pick"
        >
          {inner}
        </button>
      </li>
    );
  }
  if (r.hidden) {
    return (
      <li className="card p-3 flex gap-3 items-center min-w-0" data-testid="batch-row-removed">
        {inner}
        <button type="button" className="btn text-sm shrink-0" onClick={() => onPutBack?.(r)} data-testid="put-back">Put back</button>
      </li>
    );
  }
  return (
    <li className="flex items-stretch gap-1">
      <Link href={r.href} className="card p-3 flex gap-3 items-center flex-1 min-w-0" data-testid="batch-row">
        {inner}
      </Link>
      {r.sessionId && r.section !== "done" && (
        <button type="button" className="btn px-2" aria-label="Take off the list" onClick={() => onRemove(r.sessionId!)}><X className="w-4 h-4" /></button>
      )}
    </li>
  );
}

function Fold({ label, n, open, onToggle, testId, children }: { label: string; n: number; open: boolean; onToggle: () => void; testId: string; children: React.ReactNode }) {
  if (n === 0) return null;
  return (
    <>
      <button type="button" className="flex items-center gap-1 text-sm font-semibold self-start min-h-[44px]" onClick={onToggle} aria-expanded={open} data-testid={testId}>
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} {label} ({n})
      </button>
      {open && children}
    </>
  );
}

/** "SKU 1771" / "SKU 1771, 1772" / "3 drafts" for the remove sheet. */
function draftWords(rows: BatchRow[]): { n: number; skus: string } {
  const n = rows.reduce((t, r) => t + r.openDraftIds.length, 0);
  const skus = rows.flatMap((r) => r.toListSkus);
  return { n, skus: skus.length && skus.length <= 4 ? ` (SKU ${skus.join(", ")})` : "" };
}

function RemoveSheet({ rows, onCancel, onConfirm }: { rows: BatchRow[]; onCancel: () => void; onConfirm: (trashDrafts: boolean) => Promise<void> }) {
  const [trash, setTrash] = useState(false);
  const [busy, setBusy] = useState(false);
  const { n, skus } = draftWords(rows);
  const listed = rows.reduce((t, r) => t + r.listed + r.scheduled, 0);
  const b = rows.length === 1 ? "this batch" : `these ${rows.length} batches`;
  return (
    <div className="fixed inset-0 flex items-end sm:items-center justify-center" style={{ zIndex: Z.sheet, background: "rgba(0,0,0,0.5)" }} role="dialog" aria-modal="true" aria-label="Remove batches" data-testid="remove-sheet" onClick={() => !busy && onCancel()}>
      <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-3" style={{ background: "var(--bg-surface)" }} onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">Remove {b} from the list?</h2>
        <ul className="text-sm flex flex-col gap-1.5" style={{ color: "var(--text-secondary)" }}>
          {listed > 0 && <li>• {listed} item{listed === 1 ? "" : "s"} on eBay stay{listed === 1 ? "s" : ""} on eBay. Nothing on eBay changes.</li>}
          {n > 0 && !trash && <li>• {n} draft{n === 1 ? "" : "s"} not listed yet{skus} stay{n === 1 ? "s" : ""} in Drafts.</li>}
          <li>• You can put {rows.length === 1 ? "it" : "them"} back any time under &quot;Removed&quot; at the bottom of this page.</li>
        </ul>
        {n > 0 && (
          <label className="flex items-start gap-3 text-sm p-3 rounded-xl cursor-pointer" style={{ background: "var(--glass)" }}>
            <input type="checkbox" className="mt-0.5 w-5 h-5 shrink-0" checked={trash} onChange={(e) => setTrash(e.target.checked)} data-testid="trash-drafts" />
            <span>
              Also move the {n} unlisted draft{n === 1 ? "" : "s"}{skus} to the trash
              <span className="block text-xs" style={{ color: "var(--text-secondary)" }}>Only if you don&apos;t want to sell {n === 1 ? "it" : "them"}. You can restore {n === 1 ? "it" : "them"} from the trash in Drafts for 7 days.</span>
            </span>
          </label>
        )}
        <div className="flex gap-2 mt-1">
          <button type="button" className="btn flex-1 min-h-[44px]" disabled={busy} onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className="btn flex-1 min-h-[44px]"
            style={{ background: "var(--danger)", color: "#fff", borderColor: "var(--danger)" }}
            disabled={busy}
            onClick={async () => { setBusy(true); try { await onConfirm(trash); } finally { setBusy(false); } }}
            data-testid="remove-confirm"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Remove
          </button>
        </div>
      </div>
    </div>
  );
}

function BatchList({ rows, checkedAt, showDone, onToggleDone, showNotStarted, onToggleNotStarted, onRemove, onRemoveRows, onPutBack }: {
  rows: BatchRow[] | null;
  checkedAt: number | null;
  showDone: boolean;
  onToggleDone: () => void;
  showNotStarted: boolean;
  onToggleNotStarted: () => void;
  onRemove: (id: string) => void;
  onRemoveRows: (rows: BatchRow[], trashDrafts: boolean) => Promise<boolean>;
  onPutBack: (r: BatchRow) => void;
}) {
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  if (!rows) return <Loader2 className="w-5 h-5 animate-spin" />;
  // Newest batch first, by when it was made (never moves when opened).
  const shown = rows.filter((r) => !r.hidden);
  const removed = rows.filter((r) => r.hidden);
  const needs = shown.filter((r) => r.section === "needs");
  const notStarted = shown.filter((r) => r.section === "notStarted");
  const done = shown.filter((r) => r.section === "done");
  const pickedRows = shown.filter((r) => picked.has(r.key));
  const stop = () => { setSelecting(false); setPicked(new Set()); setSheet(false); };
  const pick = (key: string) => setPicked((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const list = (rs: BatchRow[]) => <ul className="flex flex-col gap-2">{rs.map((r) => <Row key={r.key} r={r} onRemove={onRemove} selecting={selecting} picked={picked.has(r.key)} onPick={pick} onPutBack={onPutBack} />)}</ul>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 min-h-[36px]">
        <h2 className="text-sm font-semibold">Needs work {needs.length ? `(${needs.length})` : ""}</h2>
        {checkedAt && !selecting && <span className="text-xs ml-auto" style={{ color: "var(--text-secondary)" }}>Updated {ago(checkedAt)}</span>}
        {shown.length > 0 && (
          <button type="button" className={`btn text-sm px-3 ${checkedAt && !selecting ? "" : "ml-auto"}`} onClick={() => (selecting ? stop() : setSelecting(true))} data-testid="batches-select">
            {selecting ? "Cancel" : "Select"}
          </button>
        )}
      </div>
      {selecting && <p className="text-xs -mt-1" style={{ color: "var(--text-secondary)" }}>Tap the batches you want to remove from this list.</p>}
      {needs.length === 0 ? <div className="card p-4 text-sm">Nothing waiting. Every batch from the last two weeks is listed.</div> : list(needs)}
      <Fold label="Not started" n={notStarted.length} open={showNotStarted || (selecting && notStarted.length > 0)} onToggle={onToggleNotStarted} testId="not-started-toggle">{list(notStarted)}</Fold>
      <Fold label="Completed" n={done.length} open={showDone} onToggle={onToggleDone} testId="completed-toggle">{list(done)}</Fold>
      {!selecting && (
        <Fold label="Removed" n={removed.length} open={showRemoved} onToggle={() => setShowRemoved((v) => !v)} testId="removed-toggle">
          <p className="text-xs -mt-1" style={{ color: "var(--text-secondary)" }}>Taken off the list by you. Their items are still in Drafts or on eBay.</p>
          {list(removed)}
        </Fold>
      )}
      {selecting && (
        <>
          <div className="h-20" aria-hidden />
          <div
            className="fixed left-0 right-0 bottom-0 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-2"
            style={{ zIndex: Z.actionBar, background: "var(--bg-surface)", borderTop: "1px solid var(--glass-line, var(--border))", boxShadow: "0 -4px 16px rgba(0,0,0,0.12)" }}
            data-testid="batches-select-bar"
          >
            <span className="text-sm flex-1">{picked.size ? `${picked.size} picked` : "Pick batches"}</span>
            <button type="button" className="btn text-sm min-h-[44px]" onClick={stop}>Cancel</button>
            <button
              type="button"
              className="btn text-sm min-h-[44px]"
              style={pickedRows.length ? { background: "var(--danger)", color: "#fff", borderColor: "var(--danger)" } : undefined}
              disabled={!pickedRows.length}
              onClick={() => setSheet(true)}
              data-testid="batches-remove"
            >
              <Trash2 className="w-4 h-4" /> Remove{pickedRows.length ? ` (${pickedRows.length})` : ""}
            </button>
          </div>
        </>
      )}
      {sheet && pickedRows.length > 0 && (
        <RemoveSheet rows={pickedRows} onCancel={() => setSheet(false)} onConfirm={async (trash) => { if (await onRemoveRows(pickedRows, trash)) stop(); }} />
      )}
    </div>
  );
}

function ago(at: number): string {
  const m = Math.round((Date.now() - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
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
