"use client";

// Ask-first automations (Dec 10, 2026). Each open request shows what will
// change, why, and what it means for the seller's money; approve all, some,
// or skip. Below: what Listflow did in the last 7 days.
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Check, Loader2, RefreshCw, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { goBack } from "@/lib/back-nav";
import { confirmAction } from "@/lib/confirm";
import Toast from "@/components/Toast";
import { APPROVAL_LABELS, allAuto, waitingLabel, type ApprovalModes, type ProposalKind } from "@/lib/approvals";
import AlertsPrompt from "@/components/AlertsPrompt";
import ResultsReport from "@/components/approvals/ResultsReport";
import { describeAction } from "@/lib/approvals-view";

interface Item { id: string; ebay_listing_id: string | null; title: string; action: Record<string, unknown>; reason: string | null; decision: string; exec_status: string | null; error: string | null }
interface Proposal { id: string; kind: ProposalKind; summary: { headline?: string; lines?: string[]; count?: number; waitingSince?: string } | null; created_at: string; expires_at: string | null; items: Item[] }
interface Recent { id: string; kind: ProposalKind; status: string; summary: { headline?: string } | null; created_at: string }
interface Resp { available: boolean; waiting: number; modes?: ApprovalModes; open: Proposal[]; recent: Recent[] }

const IRREVERSIBLE: Partial<Record<ProposalKind, string>> = {
  watcher_offers: "Offers go to buyers right away and can't be taken back.",
  buyer_feedback: "Feedback can't be changed once it's left.",
  smart_relist: "The old listings end; the new ones get new item numbers.",
  last_chance: "The fixed-price listings end and become 7-day auctions with new item numbers. Once someone bids, an auction can't be ended early without cancelling bids.",
  list_drafts: "These go live on eBay. eBay checks each one first; anything it refuses stays in Drafts.",
};

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

export default function ApprovalsPage() {
  const router = useRouter();
  const [data, setData] = useState<Resp | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, Set<string>>>({});
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await apiFetch<Resp>("/api/automation/proposals")); setFailed(false); }
    catch { setFailed(true); }
  }, []);
  useEffect(() => {
    apiFetch<Resp>("/api/automation/proposals").then((r) => setData(r), () => setFailed(true));
  }, []);

  function toggle(pid: string, iid: string) {
    setPicked((p) => {
      const s = new Set(p[pid] ?? []);
      if (s.has(iid)) s.delete(iid); else s.add(iid);
      return { ...p, [pid]: s };
    });
  }

  async function act(p: Proposal, action: "approve" | "skip", ids: string[] | null) {
    const n = ids ? ids.length : p.items.filter((i) => i.decision === "pending").length;
    if (action === "approve" && IRREVERSIBLE[p.kind] && !(await confirmAction({ title: `Approve ${n} change${n === 1 ? "" : "s"}?`, message: IRREVERSIBLE[p.kind], confirmLabel: "Approve" }))) return;
    setBusy(p.id);
    try {
      const r = await apiFetch<{ done?: number; failed?: number; stale?: number; skipped?: number; reason?: string | null }>(`/api/automation/proposals/${p.id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(ids ? { itemIds: ids } : {}) }),
      });
      if (action === "skip") setToast(`Skipped ${r.skipped ?? n}. Listflow won't suggest ${n === 1 ? "it" : "them"} again for 2 weeks.`);
      else {
        const parts = [`Done: ${r.done ?? 0}`];
        if (r.stale) parts.push(`${r.stale} changed on eBay since, left alone`);
        if (r.failed) parts.push(`${r.failed} didn't go through`);
        setToast(parts.join(" · ") + (r.reason ? `. ${r.reason}` : ""));
      }
      setPicked((s) => ({ ...s, [p.id]: new Set() }));
      await load();
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[900px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8">
      <div className="flex items-center gap-3 mb-4">
        <button type="button" onClick={() => goBack(router)} aria-label="Back" className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-medium">Approvals</h1>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Listflow asks before it changes your listings.</p>
        </div>
        <button type="button" onClick={() => void load()} aria-label="Refresh" className="w-11 h-11 rounded-[12px] flex items-center justify-center" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      <AlertsPrompt where="approvals" />
      <ResultsReport />

      {!data && !failed && <p className="text-xs flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Loading…</p>}
      {failed && <p className="card p-3 text-sm">Couldn&apos;t load. <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}

      {data && data.open.length === 0 && (
        <div className="card p-4 text-sm" data-testid="approvals-empty">
          <p className="font-medium">Nothing waiting for your OK.</p>
          <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
            Price drops and other changes are suggested here each morning; offers to watchers in the evening.
            {data.modes && allAuto(data.modes) ? " Listflow is set to act on its own, so you'll mostly see what it did below." : ""}
          </p>
        </div>
      )}

      <div className="flex flex-col gap-3">
        {data?.open.map((p) => {
          const pending = p.items.filter((i) => i.decision === "pending");
          const sel = [...(picked[p.id] ?? [])].filter((id) => pending.some((i) => i.id === id));
          const done = p.items.filter((i) => i.decision !== "pending");
          return (
            <section key={p.id} className="card p-3" data-testid={`proposal-${p.kind}`}>
              <p className="text-[11px] uppercase tracking-wide" style={{ color: "var(--text-tertiary)" }}>{APPROVAL_LABELS[p.kind]?.title ?? p.kind}{p.expires_at ? ` · good until ${when(p.expires_at)}` : ""}</p>
              <h2 className="text-sm font-semibold mt-0.5">{p.summary?.headline ?? `${pending.length} changes`}</h2>
              {waitingLabel(p.summary?.waitingSince) && (
                <p className="text-xs mt-1 font-medium" style={{ color: "var(--warning, #b45309)" }}>{waitingLabel(p.summary?.waitingSince)}: some of these were first suggested earlier and are still open.</p>
              )}
              {!!p.summary?.lines?.length && (
                <ul className="mt-2 text-xs flex flex-col gap-1 list-disc pl-4" style={{ color: "var(--text-secondary)" }}>
                  {p.summary.lines.map((l) => <li key={l}>{l}</li>)}
                </ul>
              )}
              {pending.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-3">
                  <button type="button" className="btn btn-primary text-sm min-h-[44px] px-4" disabled={busy === p.id} onClick={() => void act(p, "approve", null)}>
                    {busy === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Approve all {pending.length}
                  </button>
                  {sel.length > 0 && (
                    <button type="button" className="btn text-sm min-h-[44px] px-4" disabled={busy === p.id} onClick={() => void act(p, "approve", sel)}>Approve {sel.length} picked</button>
                  )}
                  <button type="button" className="btn text-sm min-h-[44px] px-4" disabled={busy === p.id} onClick={() => void act(p, "skip", sel.length ? sel : null)}>
                    <X className="w-4 h-4" /> {sel.length ? `Skip ${sel.length} picked` : "Skip all"}
                  </button>
                </div>
              )}
              <details className="mt-3" open={pending.length <= 8}>
                <summary className="text-xs cursor-pointer">See each item ({pending.length} waiting{done.length ? `, ${done.length} handled` : ""})</summary>
                <ul className="mt-2 flex flex-col divide-y" style={{ borderColor: "var(--glass-line)" }}>
                  {p.items.map((i) => {
                    const isPending = i.decision === "pending";
                    const status = i.exec_status === "done" ? "Done" : i.exec_status === "failed" ? `Didn't go through${i.error ? `: ${i.error}` : ""}` : i.exec_status === "stale" ? "Changed on eBay since; left alone" : i.exec_status === "executing" ? "Working…" : i.decision === "skipped" ? "Skipped" : null;
                    return (
                      <li key={i.id} className="py-2 flex items-start gap-2 text-xs" style={{ opacity: isPending ? 1 : 0.6 }}>
                        {isPending ? (
                          <input type="checkbox" className="mt-0.5 w-5 h-5" aria-label={`Pick ${i.title}`} checked={picked[p.id]?.has(i.id) ?? false} onChange={() => toggle(p.id, i.id)} />
                        ) : <span className="w-5" />}
                        <div className="flex-1 min-w-0">
                          <p className="font-medium truncate">{i.title}</p>
                          <p>{describeAction(p.kind, i.action)}</p>
                          {i.reason && <p style={{ color: "var(--text-tertiary)" }}>{i.reason}</p>}
                          {isPending && waitingLabel(i.action?.firstAskedAt) && <p className="font-medium" style={{ color: "var(--warning, #b45309)" }}>{waitingLabel(i.action?.firstAskedAt)}</p>}
                          {status && <p style={{ color: "var(--text-tertiary)" }}>{status}</p>}
                        </div>
                        {i.ebay_listing_id && <a href={`https://www.ebay.com/itm/${i.ebay_listing_id}`} target="_blank" rel="noreferrer" className="underline shrink-0">eBay</a>}
                      </li>
                    );
                  })}
                </ul>
              </details>
            </section>
          );
        })}
      </div>

      {!!data?.recent.length && (
        <section className="mt-6">
          <h2 className="text-sm font-semibold mb-2">What Listflow did (last 7 days)</h2>
          <ul className="card p-3 flex flex-col gap-1 text-xs">
            {data.recent.map((r) => (
              <li key={r.id}>{when(r.created_at)}: {r.summary?.headline ?? APPROVAL_LABELS[r.kind]?.title}{r.status === "auto_done" ? " (on its own)" : " (you approved)"}</li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-[11px] mt-6" style={{ color: "var(--text-tertiary)" }}>
        Want Listflow to do these by itself? <Link href="/settings?s=automation" className="underline">Settings → Automation</Link> → &ldquo;Let Listflow act on its own&rdquo;.
      </p>
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </main>
  );
}
