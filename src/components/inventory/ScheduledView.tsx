"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CalendarClock, Check, ChevronRight, ExternalLink, Hash, ListOrdered, Loader2, Pencil, X } from "lucide-react";
import { ebayItemUrl, ebayReviseUrl, signedInAsNote } from "@/lib/ebay-links";
import { useEbayUsername } from "@/lib/use-ebay-username";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { useInventoryEmbed } from "@/components/inventory/InventoryEmbed";
import { onEbayChanged } from "@/lib/ebay-sync-client";
import { confirmAction } from "@/lib/confirm";
import { parseScheduleAt, toLocalInputValue } from "@/lib/schedule-time";
import { getPageCache, setPageCache } from "@/lib/page-cache";
import Sheet from "@/components/Sheet";
import { Z } from "@/lib/z-layers";
import {
  applyOrder, byStartTime, cleanSku, groupByDay, renumberPlan, reorderPlan, timeLabel, upcoming,
  type ScheduledRow, type SkuChange,
} from "@/lib/scheduled-list";

type Problem = { draftId: string; to: string; level: "block" | "take" | "live"; message: string };

const CACHE_KEY = "inventory:scheduled";
const RETURN_TO = "/inventory?status=scheduled";

async function postSku(body: unknown): Promise<{ problems?: Problem[]; error?: string; success?: boolean }> {
  const res = await fetch("/api/scheduled/sku", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as { problems?: Problem[]; error?: string; success?: boolean };
  if (!res.ok && !j.error) j.error = "That didn't save. Try again.";
  return j;
}

/** Asks about numbers that are already used; false = stop. */
async function okToUse(problems: Problem[]): Promise<{ ok: boolean; take: boolean; confirmLive: boolean }> {
  const block = problems.find((p) => p.level === "block");
  if (block) return { ok: false, take: false, confirmLive: false };
  const take = problems.filter((p) => p.level === "take");
  const live = problems.filter((p) => p.level === "live");
  if (take.length) {
    const yes = await confirmAction({
      title: take.length === 1 ? `SKU ${take[0].to} is on a draft that isn't listed` : `${take.length} of these SKUs are on drafts that aren't listed`,
      message: `${take.map((p) => p.message).join("\n")}\n\nMove ${take.length === 1 ? "it" : "them"} here? That draft is left without a SKU.`,
      confirmLabel: "Move here",
      cancelLabel: "Go back",
    });
    if (!yes) return { ok: false, take: false, confirmLive: false };
  }
  if (live.length) {
    const yes = await confirmAction({
      title: live.length === 1 ? `SKU ${live[0].to} is already on another listing` : `${live.length} of these SKUs are already on other listings`,
      message: `${live.map((p) => p.message).join("\n\n")}`,
      confirmLabel: "Use anyway",
      cancelLabel: "Change the SKU",
    });
    if (!yes) return { ok: false, take: false, confirmLive: false };
  }
  return { ok: true, take: take.length > 0, confirmLive: live.length > 0 };
}

// Scheduled listings on eBay (Sel, Dec 18, 2026): every listing waiting to
// go live, by day and time, with its SKU up front. Fix a SKU with a tap,
// renumber several in order, and put go-live times back in SKU order.
// Shows Listflow's own copy at once, then eBay's list (eBay wins).
export default function ScheduledView() {
  const embed = useInventoryEmbed();
  const [items, setItems] = useState<ScheduledRow[] | null>(() => getPageCache<ScheduledRow[]>(CACHE_KEY) ?? null);
  const [fromEbay, setFromEbay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ebayNote = signedInAsNote(useEbayUsername());
  const [editing, setEditing] = useState<string | null>(null);
  const [newTime, setNewTime] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [rowNote, setRowNote] = useState<Record<string, string>>({});
  // SKU edit in the row.
  const [skuEdit, setSkuEdit] = useState<string | null>(null);
  const [skuText, setSkuText] = useState("");
  // Select → Renumber.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [renumberOpen, setRenumberOpen] = useState(false);
  const [start, setStart] = useState("");
  const [checked, setChecked] = useState<{ key: string; list: Problem[] } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [reordering, setReordering] = useState<string | null>(null);
  const checkSeq = useRef(0);
  const fromEbayRef = useRef(false);

  function commit(next: ScheduledRow[]) {
    setItems(next);
    setPageCache(CACHE_KEY, next);
  }

  function patchRow(listingId: string, patch: Partial<ScheduledRow>) {
    setItems((prev) => {
      const next = prev?.map((x) => (x.listingId === listingId ? { ...x, ...patch } : x)) ?? prev;
      if (next) setPageCache(CACHE_KEY, next);
      return next;
    });
  }

  function dropRow(listingId: string) {
    setItems((prev) => {
      const next = prev?.filter((x) => x.listingId !== listingId) ?? prev;
      if (next) setPageCache(CACHE_KEY, next);
      return next;
    });
  }

  function setErr(listingId: string, msg: string | null) {
    setRowError((p) => { const n = { ...p }; if (msg) n[listingId] = msg; else delete n[listingId]; return n; });
  }

  async function saveTime(listingId: string) {
    const check = newTime ? parseScheduleAt(new Date(newTime).toISOString()) : null;
    if (!check?.ok) { setErr(listingId, check && !check.ok ? check.error : "Pick a time."); return; }
    setBusy(listingId);
    try {
      const res = await fetch("/api/ebay/scheduled", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listingId, scheduleAt: check.iso }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string; scheduledFor?: string };
      if (!res.ok || j.error) throw new Error(j.error || "eBay didn't accept the new time.");
      patchRow(listingId, { startTime: j.scheduledFor ?? check.iso });
      setEditing(null);
      setErr(listingId, null);
    } catch (e) {
      setErr(listingId, (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function listNow(i: ScheduledRow) {
    if (!(await confirmAction({ title: "List this now?", message: "It goes live on eBay right away instead of at the scheduled time.", confirmLabel: "List now" }))) return;
    setBusy(i.listingId);
    try {
      const res = await fetch("/api/ebay/scheduled", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listingId: i.listingId, startNow: true }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok || j.error) throw new Error(j.error || "eBay didn't start it.");
      dropRow(i.listingId);
    } catch (e) {
      setErr(i.listingId, (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function cancel(i: ScheduledRow) {
    if (!(await confirmAction({ title: "Cancel this scheduled listing?", message: i.draftId ? "It won't go live. The item goes back to Drafts so you can list it again anytime." : "It won't go live. You can relist it later from Ended.", confirmLabel: "Cancel listing" }))) return;
    setBusy(i.listingId);
    try {
      const res = await fetch("/api/ebay/delist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(i.draftId ? { draftId: i.draftId } : { listingId: i.listingId }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok || j.error) throw new Error(j.error || "eBay didn't cancel it.");
      dropRow(i.listingId);
    } catch (e) {
      setErr(i.listingId, (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** Saves SKU changes one by one (on Listflow, then on eBay). Returns how many worked. */
  async function runChanges(changes: SkuChange[], opts: { take: boolean; confirmLive: boolean }): Promise<number> {
    const { order, stuck } = applyOrder(changes);
    for (const s of stuck) setErr(s.listingId, `Couldn't change ${s.from ?? "(no SKU)"} to ${s.to}: two items would swap numbers. Change one to a spare number first.`);
    let done = 0;
    for (const c of order) {
      setProgress(order.length > 1 ? `Updating SKU ${done + 1} of ${order.length}…` : "Updating SKU on eBay…");
      setBusy(c.listingId);
      const r = await postSku({ mode: "apply", changes: [{ draftId: c.draftId, to: c.to }], take: opts.take, confirmLive: opts.confirmLive }).catch((e) => ({ error: (e as Error).message }));
      if (r.error) {
        setErr(c.listingId, r.error);
      } else {
        done += 1;
        patchRow(c.listingId, { sku: c.to });
        setErr(c.listingId, null);
        setRowNote((p) => ({ ...p, [c.listingId]: `SKU changed on eBay${c.from ? ` (was ${c.from})` : ""}. The photos still show the old bag number.` }));
      }
    }
    setBusy(null);
    setProgress(null);
    return done;
  }

  async function saveSku(i: ScheduledRow) {
    const to = cleanSku(skuText);
    if (!i.draftId) return;
    if (!to) { setErr(i.listingId, "Type a SKU (letters and numbers)."); return; }
    if (to === (i.sku ?? "")) { setSkuEdit(null); return; }
    setBusy(i.listingId);
    const check = await postSku({ mode: "check", changes: [{ draftId: i.draftId, to }] }).catch((e) => ({ error: (e as Error).message, problems: undefined }));
    setBusy(null);
    if (check.error) { setErr(i.listingId, check.error); return; }
    const probs = check.problems ?? [];
    const block = probs.find((p) => p.level === "block");
    if (block) { setErr(i.listingId, block.message); return; }
    const ans = await okToUse(probs);
    if (!ans.ok) return;
    setSkuEdit(null);
    await runChanges([{ draftId: i.draftId, listingId: i.listingId, from: i.sku, to }], ans);
  }

  const rows = useMemo(() => byStartTime(items ?? []), [items]);
  const pickedRows = useMemo(() => rows.filter((r) => picked.has(r.listingId)), [rows, picked]);
  const plan = useMemo(() => (renumberOpen ? renumberPlan(pickedRows, start) : null), [renumberOpen, pickedRows, start]);
  const planKey = plan && plan.length ? plan.map((c) => `${c.draftId}:${c.to}`).join(",") : "";
  // Server answers for exactly this plan (an older answer never shows).
  const problems = checked && checked.key === planKey ? checked.list : null;
  const checking = !!planKey && !problems;
  const timeMoves = useMemo(() => reorderPlan(upcoming(rows)), [rows]);

  // Check the renumber plan with the server as the start number changes.
  useEffect(() => {
    if (!planKey || !plan) return;
    const seq = ++checkSeq.current;
    const t = setTimeout(() => {
      postSku({ mode: "check", changes: plan.map((c) => ({ draftId: c.draftId, to: c.to })) })
        .then((r) => r.problems ?? (r.error ? [{ draftId: "", to: "", level: "block" as const, message: r.error }] : []))
        .catch((e) => [{ draftId: "", to: "", level: "block" as const, message: (e as Error).message }])
        .then((list) => { if (seq === checkSeq.current) setChecked({ key: planKey, list }); });
    }, 400);
    return () => clearTimeout(t);
  }, [planKey, plan]);

  async function applyRenumber() {
    if (!plan?.length || !problems) return;
    const ans = await okToUse(problems);
    if (!ans.ok) return;
    setRenumberOpen(false);
    setSelecting(false);
    setPicked(new Set());
    await runChanges(plan, ans);
  }

  async function reorderTimes() {
    const moves = timeMoves;
    if (!moves.length) return;
    if (!(await confirmAction({
      title: "Put go-live times in SKU order?",
      message: `${moves.length} listing${moves.length === 1 ? "" : "s"} swap go-live times so the lowest SKU goes live first. The same times are used; only who gets which one changes. Items going live in the next 15 minutes are left as they are.`,
      confirmLabel: "Reorder times",
    }))) return;
    let done = 0;
    for (const m of moves) {
      setReordering(`Moving ${done + 1} of ${moves.length}…`);
      setBusy(m.listingId);
      try {
        const res = await fetch("/api/ebay/scheduled", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listingId: m.listingId, scheduleAt: m.to }) });
        const j = (await res.json().catch(() => ({}))) as { error?: string; scheduledFor?: string };
        if (!res.ok || j.error) throw new Error(j.error || "eBay didn't accept the new time.");
        patchRow(m.listingId, { startTime: j.scheduledFor ?? m.to });
        setErr(m.listingId, null);
        done += 1;
      } catch (e) {
        setErr(m.listingId, (e as Error).message);
      }
    }
    setBusy(null);
    setReordering(null);
  }

  const [rev, setRev] = useState(0);
  useEffect(() => {
    let off = false;
    // Listflow's own copy first (instant), then eBay's list.
    if (rev === 0) {
      apiFetch<{ items?: ScheduledRow[] }>("/api/scheduled")
        .then((r) => { if (!off) setItems((cur) => (cur && fromEbayRef.current ? cur : r.items ?? [])); })
        .catch(() => {});
    }
    apiFetch<{ items?: ScheduledRow[]; error?: string }>("/api/ebay/scheduled")
      .then((r) => {
        if (off) return;
        if (r.error) { setError(r.error); return; }
        fromEbayRef.current = true;
        setFromEbay(true);
        commit(r.items ?? []);
      })
      .catch((e) => { if (!off) setError((e as Error).message); });
    return () => { off = true; };
  }, [rev]);
  // Background eBay sync saw changes (a scheduled listing went live): refresh.
  useEffect(() => onEbayChanged(() => setRev((r) => r + 1)), []);

  const groups = groupByDay(rows);
  const anyBusy = busy !== null || progress !== null || reordering !== null;

  return (
    <main className="min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-40">
      {embed ? embed.header : (
      <div className="flex items-center gap-2 mb-4">
        <Link href="/inventory?status=live" aria-label="Back to listings" className="p-2 -ml-2"><ArrowLeft className="w-5 h-5" /></Link>
        <h1 className="text-xl font-medium">Scheduled on eBay</h1>
      </div>
      )}
      <p className="text-xs mb-3" style={{ color: "var(--text-tertiary)" }}>
        Listings waiting to go live. Tap a SKU to fix it, or Select to renumber several in order. Changes go to eBay right away; buyers never see the SKU.
        {ebayNote && <><br />{ebayNote}.</>}
      </p>
      {error && (
        <div className="card p-4 text-sm mb-3" role="alert">
          {error}
          <button type="button" className="btn text-sm py-1 px-2 ml-2" onClick={() => { setError(null); setRev((r) => r + 1); }}>Retry</button>
        </div>
      )}
      {!items && !error && <Loader2 className="w-5 h-5 animate-spin" />}
      {items && rows.length === 0 && (fromEbay || error) && <div className="card p-4 text-sm">Nothing scheduled right now.</div>}
      {items && rows.length === 0 && !fromEbay && !error && <Loader2 className="w-5 h-5 animate-spin" />}

      {rows.length > 0 && (
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <button type="button" className="btn text-sm min-h-[44px]" disabled={anyBusy}
            onClick={() => { setSelecting((v) => !v); setPicked(new Set()); setRenumberOpen(false); }}>
            {selecting ? <><X className="w-4 h-4" /> Done</> : <><Check className="w-4 h-4" /> Select</>}
          </button>
          {selecting && (
            <button type="button" className="btn text-sm min-h-[44px]" onClick={() => setPicked(picked.size === rows.length ? new Set() : new Set(rows.map((r) => r.listingId)))}>
              {picked.size === rows.length ? "Pick none" : "Pick all"}
            </button>
          )}
          {!fromEbay && !error && <span className="text-xs flex items-center gap-1" style={{ color: "var(--text-tertiary)" }}><Loader2 className="w-3 h-3 animate-spin" /> Checking eBay…</span>}
        </div>
      )}

      {timeMoves.length > 0 && !selecting && (
        <div className="card p-3 mb-3 text-sm flex items-center gap-3" role="status" data-testid="reorder-times">
          <ListOrdered className="w-4 h-4 shrink-0" style={{ color: "var(--warning-border)" }} />
          <span className="flex-1">{reordering ?? "Go-live times are out of SKU order."}</span>
          <button type="button" className="btn btn-primary text-sm min-h-[44px]" disabled={anyBusy} onClick={() => void reorderTimes()}>Reorder times</button>
        </div>
      )}
      {progress && <p className="text-sm mb-3 flex items-center gap-2" role="status"><Loader2 className="w-4 h-4 animate-spin" /> {progress}</p>}

      {groups.map((g) => (
        <section key={g.label} className="mb-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: "var(--text-tertiary)" }}>{g.label} · {g.rows.length}</h2>
          <ul className="flex flex-col gap-2">
            {g.rows.map((i) => {
              const isPicked = picked.has(i.listingId);
              return (
              <li key={i.listingId} className="card p-3" style={isPicked ? { outline: "2px solid var(--accent)" } : undefined}
                onClick={selecting && i.draftId ? () => setPicked((p) => { const n = new Set(p); if (n.has(i.listingId)) n.delete(i.listingId); else n.add(i.listingId); return n; }) : undefined}>
              <div className="flex gap-3 items-center">
                {selecting && (
                  <span className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center border" aria-hidden
                    style={{ borderColor: "var(--border)", background: isPicked ? "var(--accent)" : "transparent", opacity: i.draftId ? 1 : 0.3 }}>
                    {isPicked && <Check className="w-4 h-4 text-white" />}
                  </span>
                )}
                {/* SKU first: it's what matches the bag on the shelf. */}
                {skuEdit === i.listingId ? null : (
                  <button type="button" className="shrink-0 min-w-[64px] min-h-[44px] px-2 rounded-lg text-base font-bold flex items-center justify-center gap-1"
                    style={{ background: "var(--glass)", color: i.sku ? "var(--text-primary)" : "var(--warning-text)" }}
                    disabled={selecting || !i.draftId || anyBusy}
                    aria-label={i.sku ? `SKU ${i.sku}, change it` : "No SKU, add one"}
                    onClick={(e) => { e.stopPropagation(); setSkuEdit(i.listingId); setSkuText(i.sku ?? ""); setErr(i.listingId, null); }}>
                    {i.sku ?? "No SKU"}
                    {!selecting && i.draftId && <Pencil className="w-3 h-3 opacity-60" />}
                  </button>
                )}
                {i.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element -- eBay / Listflow thumbnail
                  <img src={i.thumbnail} alt="" loading="lazy" decoding="async" className="w-12 h-12 rounded-lg object-cover shrink-0" />
                ) : <div className="w-12 h-12 rounded-lg shrink-0" style={{ background: "var(--glass)" }} />}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate">{i.title}</p>
                  <p className="text-xs flex items-center gap-1" style={{ color: "var(--text-secondary)" }}>
                    <CalendarClock className="w-3.5 h-3.5" />
                    {i.startTime ? timeLabel(i.startTime) : "Scheduled"}
                    {i.price != null ? ` · ${formatMoney(i.price)}` : ""}
                  </p>
                </div>
                {!selecting && (ebayReviseUrl(i.listingId) ? (
                  <a href={ebayReviseUrl(i.listingId)!} target="_blank" rel="noreferrer" className="btn text-sm" aria-label="Edit on eBay" title={ebayNote ?? "Edit on eBay"}><ExternalLink className="w-3.5 h-3.5" /></a>
                ) : ebayItemUrl(i.listingId) ? (
                  <a href={ebayItemUrl(i.listingId)!} target="_blank" rel="noreferrer" className="btn text-sm" aria-label="View on eBay"><ExternalLink className="w-3.5 h-3.5" /></a>
                ) : null)}
                {!selecting && (
                  <Link href={i.draftId ? `/drafts/${i.draftId}?from=${encodeURIComponent(RETURN_TO)}` : `/store/edit/${i.listingId}`} className="btn text-sm">Edit <ChevronRight className="w-3.5 h-3.5" /></Link>
                )}
              </div>
              {skuEdit === i.listingId && (
                <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void saveSku(i); }}>
                  <input autoFocus inputMode="numeric" className="input flex-1 min-h-[44px] text-base font-bold" aria-label="New SKU" value={skuText}
                    onChange={(e) => setSkuText(cleanSku(e.target.value))} />
                  <button type="submit" className="btn btn-primary min-h-[44px]" disabled={busy === i.listingId}>
                    {busy === i.listingId ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
                  </button>
                  <button type="button" className="btn min-h-[44px]" onClick={() => setSkuEdit(null)}>Back</button>
                </form>
              )}
              {!selecting && editing === i.listingId ? (
                <div className="mt-3 flex flex-col gap-2">
                  <input type="datetime-local" className="input w-full min-h-[44px]" value={newTime} aria-label="New go-live time"
                    min={toLocalInputValue(new Date(Date.now() + 15 * 60_000))} max={toLocalInputValue(new Date(Date.now() + 21 * 86_400_000))}
                    onChange={(e) => setNewTime(e.target.value)} />
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-primary flex-1 min-h-[44px]" disabled={busy === i.listingId} onClick={() => void saveTime(i.listingId)}>
                      {busy === i.listingId ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Save time
                    </button>
                    <button type="button" className="btn flex-1 min-h-[44px]" onClick={() => setEditing(null)}>Back</button>
                  </div>
                </div>
              ) : !selecting && skuEdit !== i.listingId ? (
                <div className="mt-1 flex flex-wrap gap-x-4 text-sm">
                  <button type="button" className="underline min-h-[44px]" style={{ color: "var(--accent-text)" }} disabled={anyBusy} onClick={() => void listNow(i)}>
                    List now
                  </button>
                  <button type="button" className="underline min-h-[44px]" style={{ color: "var(--accent-text)" }} disabled={anyBusy}
                    onClick={() => { setEditing(i.listingId); setNewTime(i.startTime ? toLocalInputValue(new Date(i.startTime)) : ""); }}>
                    Change time
                  </button>
                  <button type="button" className="underline min-h-[44px]" style={{ color: "var(--danger)" }} disabled={anyBusy} onClick={() => void cancel(i)}>
                    {busy === i.listingId ? "Working…" : i.draftId ? "Cancel (back to Drafts)" : "Cancel"}
                  </button>
                </div>
              ) : null}
              {rowError[i.listingId] && <p className="text-xs mt-1" role="alert" style={{ color: "var(--danger)" }}>{rowError[i.listingId]}</p>}
              {!rowError[i.listingId] && rowNote[i.listingId] && <p className="text-xs mt-1" style={{ color: "var(--success)" }}>{rowNote[i.listingId]}</p>}
              </li>
              );
            })}
          </ul>
        </section>
      ))}

      {selecting && !renumberOpen && (
        <div className="content-bar fixed left-0 right-0 max-w-md mx-auto px-5" style={{ bottom: "calc(88px + env(safe-area-inset-bottom) + var(--tray-offset, 0px))", zIndex: Z.actionBar }}>
          <div className="card p-3 flex gap-2 items-center">
            <span className="flex-1 text-sm">{picked.size} picked</span>
            <button type="button" className="btn btn-primary min-h-[44px]" disabled={picked.size === 0}
              onClick={() => { setStart(pickedRows[0]?.sku && /^\d+$/.test(pickedRows[0].sku) ? pickedRows[0].sku : ""); setRenumberOpen(true); }}>
              <Hash className="w-4 h-4" /> Renumber in order
            </button>
          </div>
        </div>
      )}

      <Sheet open={renumberOpen} onClose={() => setRenumberOpen(false)} title={`Renumber ${pickedRows.length} in order`}
        footer={
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary flex-1 min-h-[44px]"
              disabled={!plan?.length || checking || !problems || problems.some((p) => p.level === "block")}
              onClick={() => void applyRenumber()}>
              Change {plan?.length ?? 0} on eBay
            </button>
            <button type="button" className="btn flex-1 min-h-[44px]" onClick={() => setRenumberOpen(false)}>Back</button>
          </div>
        }>
        <p className="text-xs mb-3" style={{ color: "var(--text-tertiary)" }}>The first one (earliest go-live time) gets this number, the next one gets the next number, and so on.</p>
        <label className="text-xs block mb-1" style={{ color: "var(--text-secondary)" }} htmlFor="renumber-start">First SKU</label>
        <input id="renumber-start" inputMode="numeric" className="input w-full min-h-[44px] text-base font-bold mb-3" value={start}
          onChange={(e) => setStart(e.target.value.replace(/\D/g, "").slice(0, 12))} placeholder="e.g. 1842" />
        {plan === null && start && <p className="text-sm mb-2" style={{ color: "var(--danger)" }}>Use numbers only.</p>}
        {plan && plan.length === 0 && <p className="text-sm mb-2">They already have these numbers.</p>}
        {plan && plan.length > 0 && (
          <ul className="flex flex-col gap-1 mb-3 text-sm">
            {plan.map((c) => {
              const p = problems?.find((x) => x.draftId === c.draftId);
              const color = p?.level === "block" ? "var(--danger)" : p ? "var(--warning-text)" : "var(--text-primary)";
              return (
                <li key={c.draftId}>
                  <span style={{ color }}><b>{c.from ?? "No SKU"}</b> → <b>{c.to}</b></span>
                  {p && <span className="block text-xs" style={{ color }}>{p.message}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {problems?.some((p) => !p.draftId) && <p className="text-xs mb-2" role="alert" style={{ color: "var(--danger)" }}>{problems.find((p) => !p.draftId)!.message}</p>}
        {checking && <p className="text-xs mb-2 flex items-center gap-1" style={{ color: "var(--text-tertiary)" }}><Loader2 className="w-3 h-3 animate-spin" /> Checking these numbers…</p>}
      </Sheet>
    </main>
  );
}
