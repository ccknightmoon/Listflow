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
import { APPROVAL_LABELS, allAuto, offersNeedRecheck, waitingLabel, type ApprovalModes, type ProposalKind } from "@/lib/approvals";
import AlertsPrompt from "@/components/AlertsPrompt";
import ResultsReport from "@/components/approvals/ResultsReport";
import { describeAction } from "@/lib/approvals-view";
import { DropAmountEditor } from "@/components/approvals/AmountEditors";
import OfferSendCard from "@/components/approvals/OfferSendCard";
import RecentRow, { type RecentRowData } from "@/components/approvals/RecentRow";
import { bigDrop, checkTypedPrice, dropEditable, fromNowOnOffer, readDropAction, type ApproveEdits } from "@/lib/approval-edits";
import type { LadderStep } from "@/lib/aging";
import { Z } from "@/lib/z-layers";

interface Item { id: string; ebay_listing_id: string | null; title: string; action: Record<string, unknown>; reason: string | null; decision: string; exec_status: string | null; error: string | null; thumbnail?: string | null }
interface Proposal { id: string; kind: ProposalKind; summary: { headline?: string; lines?: string[]; count?: number; waitingSince?: string } | null; created_at: string; expires_at: string | null; items: Item[] }
interface Resp { available: boolean; waiting: number; modes?: ApprovalModes; settings?: { ladder: LadderStep[] | null; offerPercent: number | null }; open: Proposal[]; recent: RecentRowData[] }

const IRREVERSIBLE: Partial<Record<ProposalKind, string>> = {
  buyer_feedback: "Feedback can't be changed once it's left. This can't be undone.",
  smart_relist: "The old listings end; the new ones get new item numbers. This can't be undone.",
  last_chance: "The fixed-price listings end and become 7-day auctions with new item numbers. Until someone bids, you can turn one back to fixed price (Undo under What Listflow did). After a bid, it can't be undone.",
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
  const [edits, setEdits] = useState<Record<string, ApproveEdits>>({});
  const [editing, setEditing] = useState<string | null>(null); // item id with its price box open
  const [typedText, setTypedText] = useState("");
  const [undoBar, setUndoBar] = useState<{ id: string; text: string } | null>(null);
  const [openUndo, setOpenUndo] = useState<string | null>(null);
  useEffect(() => {
    if (!undoBar) return;
    const t = setTimeout(() => setUndoBar(null), 10_000);
    return () => clearTimeout(t);
  }, [undoBar]);

  const load = useCallback(async () => {
    try { setData(await apiFetch<Resp>("/api/automation/proposals")); setFailed(false); }
    catch { setFailed(true); }
  }, []);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let on = true;
    (async () => {
      const first = await apiFetch<Resp>("/api/automation/proposals");
      const offers = first.open.find((p) => p.kind === "watcher_offers");
      // Who eBay lets you offer to changes: a list from hours ago is checked
      // again first. Everything else on the page is usable meanwhile, and if
      // the check fails the list from before stays.
      const old = !!offers && offersNeedRecheck(offers.created_at);
      if (!on) return;
      setData(first);
      setChecking(old);
      if (!old) return;
      const r = await apiFetch<{ refreshed?: boolean }>("/api/automation/proposals/refresh-offers", { method: "POST", timeoutMs: 25_000 }).catch(() => null);
      if (r?.refreshed && on) await load();
      if (on) setChecking(false);
    })().catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [load]);

  function toggle(pid: string, iid: string) {
    setPicked((p) => {
      const s = new Set(p[pid] ?? []);
      if (s.has(iid)) s.delete(iid); else s.add(iid);
      return { ...p, [pid]: s };
    });
  }

  function setTyped(p: Proposal, itemId: string, price: number | null) {
    setEdits((e) => {
      const cur = e[p.id] ?? {};
      const prices = { ...(cur.prices ?? {}) };
      if (price == null) delete prices[itemId]; else prices[itemId] = price;
      return { ...e, [p.id]: { ...cur, prices } };
    });
  }

  async function act(p: Proposal, action: "approve" | "skip", ids: string[] | null, leftOut: string[] = []) {
    const n = ids ? ids.length : p.items.filter((i) => i.decision === "pending").length;
    const ed = action === "approve" ? edits[p.id] ?? {} : {};
    if (action === "approve" && IRREVERSIBLE[p.kind] && !(await confirmAction({ title: `Approve ${n} change${n === 1 ? "" : "s"}?`, message: IRREVERSIBLE[p.kind], confirmLabel: "Approve" }))) return;
    setBusy(p.id);
    try {
      const r = await apiFetch<{ done?: number; failed?: number; stale?: number; skipped?: number; unchanged?: number; reason?: string | null }>(`/api/automation/proposals/${p.id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(ids ? { itemIds: ids } : {}), ...(action === "approve" ? { edits: ed } : {}) }),
      });
      if (action === "skip") setToast(`Skipped ${r.skipped ?? n}. Listflow won't suggest ${n === 1 ? "it" : "them"} again for 2 weeks.`);
      else {
        // Offers the seller unticked: left alone for 2 weeks, like Skip.
        if (leftOut.length) await apiFetch(`/api/automation/proposals/${p.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "skip", itemIds: leftOut }) }).catch(() => null);
        const offers = p.kind === "watcher_offers";
        const parts = [offers ? `Sent ${r.done ?? 0} offer${r.done === 1 ? "" : "s"}` : `Done: ${r.done ?? 0}`];
        if (r.unchanged) parts.push(`${r.unchanged} left as they were`);
        if (r.stale) parts.push(offers ? `${r.stale} can't get an offer right now (price changed, or nobody left to offer to)` : `${r.stale} changed on eBay since, left alone`);
        if (r.failed) parts.push(`${r.failed} didn't go through`);
        const text = parts.join(" · ") + (r.reason ? `. ${r.reason}` : "");
        const verb: Partial<Record<ProposalKind, string>> = { price_drops: "Lowered", promoted: "Promoted", last_chance: "Started auctions for", list_drafts: "Listing" };
        if (verb[p.kind] && (r.done ?? 0) > 0) setUndoBar({ id: p.id, text: `${verb[p.kind]} ${r.done} item${r.done === 1 ? "" : "s"}.${parts.length > 1 ? ` ${parts.slice(1).join(" · ")}.` : ""}` });
        else setToast(text);
        // Approved a different amount: offer to use it from now on (never changes Settings by itself).
        const next = (r.done ?? 0) > 0 ? fromNowOnOffer(p.kind, ed, { ladder: data?.settings?.ladder ?? null, offerPercent: data?.settings?.offerPercent ?? null }) : null;
        if (next && (await confirmAction({ title: next.label, message: "Changes what Listflow suggests next time (and what it does on its own, if you let it). You can change it any time in Settings → Automation.", confirmLabel: "Yes, from now on", cancelLabel: "Just this time" }))) {
          await apiFetch("/api/settings/automation", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next.patch) }).then(() => setToast("Saved for next time ✓"), (e: Error) => setToast(e.message));
        }
      }
      setPicked((s) => ({ ...s, [p.id]: new Set() }));
      setEdits((e) => { const x = { ...e }; delete x[p.id]; return x; });
      await load();
    } catch (e) {
      setToast((e as Error).message);
      await load(); // the list may have been replaced or already handled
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

      {/* Came from the offers alert, but they're gone (sent, skipped, or nobody left to offer to). */}
      {data && data.open.length > 0 && window.location.search.includes("show=offers") && !data.open.some((p) => p.kind === "watcher_offers") && (
        <p className="card p-3 text-sm mb-3" data-testid="no-offers">No offers to send right now: they&apos;re already sent, or nobody is left to offer to. New ones come in the evening.</p>
      )}

      <div className="flex flex-col gap-3">
        {data?.open.map((p) => {
          const pending = p.items.filter((i) => i.decision === "pending");
          const sel = [...(picked[p.id] ?? [])].filter((id) => pending.some((i) => i.id === id));
          const done = p.items.filter((i) => i.decision !== "pending");
          if (p.kind === "watcher_offers") {
            if (!pending.length) return null;
            return (
              <OfferSendCard key={p.id} items={pending} goodUntil={p.expires_at ? when(p.expires_at) : null} edits={edits[p.id] ?? {}} busy={busy === p.id} checking={checking}
                onEdits={(e) => setEdits((x) => ({ ...x, [p.id]: e }))}
                onSend={(ids, leftOut) => void act(p, "approve", ids, leftOut)}
                onSkipAll={() => void act(p, "skip", null)} />
            );
          }
          return (
            <section key={p.id} className="card p-3" data-testid={`proposal-${p.kind}`}>
              <p className="text-xs uppercase tracking-wide" style={{ color: "var(--text-tertiary)" }}>{APPROVAL_LABELS[p.kind]?.title ?? p.kind}{p.expires_at ? ` · good until ${when(p.expires_at)}` : ""}</p>
              <h2 className="text-sm font-semibold mt-0.5">{p.summary?.headline ?? `${pending.length} changes`}</h2>
              {waitingLabel(p.summary?.waitingSince) && (
                <p className="text-xs mt-1 font-medium" style={{ color: "var(--warning, #b45309)" }}>{waitingLabel(p.summary?.waitingSince)}: some of these were first suggested earlier and are still open.</p>
              )}
              {!!p.summary?.lines?.length && (
                <ul className="mt-2 text-xs flex flex-col gap-1 list-disc pl-4" style={{ color: "var(--text-secondary)" }}>
                  {p.summary.lines.map((l) => <li key={l}>{l}</li>)}
                </ul>
              )}
              {pending.length > 0 && p.kind === "price_drops" && <DropAmountEditor items={pending} edits={edits[p.id] ?? {}} onChange={(e) => setEdits((x) => ({ ...x, [p.id]: e }))} />}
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
                          {isPending && p.kind === "price_drops" && (() => {
                            const d = readDropAction(i.action);
                            if (!dropEditable(d)) return null;
                            const typed = edits[p.id]?.prices?.[i.id];
                            if (editing !== i.id) {
                              return (
                                <p className="mt-0.5">
                                  {typed != null && <span className="font-medium">Your price: ${typed.toFixed(2)} <span style={{ color: "var(--text-tertiary)" }}>(edited)</span> </span>}
                                  <button type="button" className="underline min-h-[44px]" data-testid="edit-price" onClick={() => { setEditing(i.id); setTypedText(typed != null ? typed.toFixed(2) : d.to.toFixed(2)); }}>{typed != null ? "Change" : "Change price"}</button>
                                  {typed != null && <button type="button" className="underline ml-2 min-h-[44px]" onClick={() => setTyped(p, i.id, null)}>Undo edit</button>}
                                </p>
                              );
                            }
                            const check = checkTypedPrice(d, typedText);
                            return (
                              <div className="mt-1 flex flex-wrap items-center gap-2" data-testid="price-box">
                                <span>$</span>
                                <input className="input py-1 w-24 text-base" inputMode="decimal" aria-label={`New price for ${i.title}`} value={typedText} onChange={(e) => setTypedText(e.target.value)} autoFocus />
                                <button type="button" className="btn text-sm min-h-[44px] px-3" disabled={"error" in check} onClick={async () => {
                                  if ("error" in check) return;
                                  if (bigDrop(d.from, check.price) && !(await confirmAction({ title: "That's a big drop. Are you sure?", message: `$${d.from.toFixed(2)} → $${check.price.toFixed(2)} is more than 30% off today's price.`, confirmLabel: "Yes, use it" }))) return;
                                  setTyped(p, i.id, Math.round(check.price * 100) === Math.round(d.to * 100) ? null : check.price);
                                  setEditing(null);
                                }}>Save</button>
                                <button type="button" className="underline text-xs" onClick={() => setEditing(null)}>Cancel</button>
                                <span className="w-full" style={{ color: "error" in check ? "var(--danger)" : "var(--text-tertiary)" }}>{"error" in check ? check.error : `Lowest allowed: $${d.lowest.toFixed(2)}${i.action.limitedBy ? ` (your ${String(i.action.limitedBy)})` : ""}. Today: $${d.from.toFixed(2)}.`}</span>
                              </div>
                            );
                          })()}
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

      <div className="mt-3"><ResultsReport /></div>

      {!!data?.recent.length && (
        <section className="mt-6">
          <h2 className="text-sm font-semibold mb-2">What Listflow did (last 7 days)</h2>
          <ul className="card p-3 flex flex-col divide-y text-xs" style={{ borderColor: "var(--glass-line)" }} data-testid="recent-list">
            {data.recent.map((r) => (
              <RecentRow key={`${r.id}:${openUndo === r.id ? "open" : ""}`} r={r} openNow={openUndo === r.id} onDone={(m) => { setOpenUndo(null); setToast(m); void load(); }} />
            ))}
          </ul>
        </section>
      )}

      <p className="text-xs mt-6" style={{ color: "var(--text-tertiary)" }}>
        Want Listflow to do these by itself? <Link href="/settings?s=automation" className="underline">Settings → Automation</Link> → &ldquo;Let Listflow act on its own&rdquo;.
      </p>
      {undoBar && (
        <div style={{ zIndex: Z.toast }} className="fixed left-1/2 -translate-x-1/2 bottom-6 w-[calc(100%-2.5rem)] max-w-md card p-3 flex items-center gap-3 text-sm" role="status" data-testid="undo-bar">
          <span className="flex-1">{undoBar.text}</span>
          <button type="button" className="underline font-medium min-h-[44px]" onClick={() => { setOpenUndo(undoBar.id); setUndoBar(null); setTimeout(() => document.querySelector("[data-testid=undo-panel]")?.scrollIntoView({ behavior: "smooth", block: "center" }), 300); }}>Undo</button>
        </div>
      )}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </main>
  );
}
