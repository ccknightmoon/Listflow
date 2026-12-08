"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CalendarClock, ChevronRight, ExternalLink, Loader2, Pencil } from "lucide-react";
import { ebayItemUrl, ebayReviseUrl, signedInAsNote } from "@/lib/ebay-links";
import { useEbayUsername } from "@/lib/use-ebay-username";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { useInventoryEmbed } from "@/components/inventory/InventoryEmbed";
import { onEbayChanged } from "@/lib/ebay-sync-client";
import { confirmAction } from "@/lib/confirm";
import { formatScheduled, parseScheduleAt, toLocalInputValue } from "@/lib/schedule-time";

interface Scheduled { listingId: string; title: string; price: number | null; thumbnail: string | null; startTime: string | null; draftId: string | null }

// Scheduled listings on eBay: finish them here (Edit in Listflow) or in the
// eBay app (Selling → Scheduled, then "List it now").
export default function ScheduledView() {
  const embed = useInventoryEmbed();
  const [items, setItems] = useState<Scheduled[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ebayNote = signedInAsNote(useEbayUsername());
  // Change time / cancel (Dec 2026).
  const [editing, setEditing] = useState<string | null>(null);
  const [newTime, setNewTime] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  async function saveTime(listingId: string) {
    const check = newTime ? parseScheduleAt(new Date(newTime).toISOString()) : null;
    if (!check?.ok) { setRowError((p) => ({ ...p, [listingId]: check && !check.ok ? check.error : "Pick a time." })); return; }
    setBusy(listingId);
    try {
      const res = await fetch("/api/ebay/scheduled", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listingId, scheduleAt: check.iso }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string; scheduledFor?: string };
      if (!res.ok || j.error) throw new Error(j.error || "eBay didn't accept the new time.");
      setItems((prev) => prev?.map((x) => (x.listingId === listingId ? { ...x, startTime: j.scheduledFor ?? check.iso } : x)) ?? prev);
      setEditing(null);
      setRowError((p) => { const n = { ...p }; delete n[listingId]; return n; });
    } catch (e) {
      setRowError((p) => ({ ...p, [listingId]: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  }

  async function listNow(i: Scheduled) {
    if (!(await confirmAction({ title: "List this now?", message: "It goes live on eBay right away instead of at the scheduled time.", confirmLabel: "List now" }))) return;
    setBusy(i.listingId);
    try {
      const res = await fetch("/api/ebay/scheduled", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listingId: i.listingId, startNow: true }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok || j.error) throw new Error(j.error || "eBay didn't start it.");
      setItems((prev) => prev?.filter((x) => x.listingId !== i.listingId) ?? prev);
    } catch (e) {
      setRowError((p) => ({ ...p, [i.listingId]: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  }

  async function cancel(i: Scheduled) {
    if (!(await confirmAction({ title: "Cancel this scheduled listing?", message: i.draftId ? "It won't go live. The item goes back to Drafts so you can list it again anytime." : "It won't go live. You can relist it later from Ended.", confirmLabel: "Cancel listing" }))) return;
    setBusy(i.listingId);
    try {
      const res = await fetch("/api/ebay/delist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(i.draftId ? { draftId: i.draftId } : { listingId: i.listingId }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok || j.error) throw new Error(j.error || "eBay didn't cancel it.");
      setItems((prev) => prev?.filter((x) => x.listingId !== i.listingId) ?? prev);
    } catch (e) {
      setRowError((p) => ({ ...p, [i.listingId]: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  }

  const [rev, setRev] = useState(0);
  useEffect(() => {
    apiFetch<{ items?: Scheduled[]; error?: string }>("/api/ebay/scheduled")
      .then((r) => (r.error ? setError(r.error) : setItems(r.items ?? [])))
      .catch((e) => setError((e as Error).message));
  }, [rev]);
  // Background eBay sync saw changes (a scheduled listing went live): refresh.
  useEffect(() => onEbayChanged(() => setRev((r) => r + 1)), []);

  return (
    <main className="min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-28">
      {embed ? embed.header : (
      <div className="flex items-center gap-2 mb-4">
        <Link href="/inventory?status=live" aria-label="Back to listings" className="p-2 -ml-2"><ArrowLeft className="w-5 h-5" /></Link>
        <h1 className="text-xl font-medium">Scheduled on eBay</h1>
      </div>
      )}
      <p className="text-xs mb-4" style={{ color: "var(--text-tertiary)" }}>
        Listings waiting to go live. Finish one here, or in the eBay app under Selling → Scheduled (&quot;List it now&quot; starts it right away).
        {ebayNote && <><br />{ebayNote}.</>}
      </p>
      {error && (
        <div className="card p-4 text-sm" role="alert">
          {error}
          <button type="button" className="btn text-xs py-1 px-2 ml-2" onClick={() => { setError(null); setItems(null); setRev((r) => r + 1); }}>Retry</button>
        </div>
      )}
      {!items && !error && <Loader2 className="w-5 h-5 animate-spin" />}
      {items && items.length === 0 && <div className="card p-4 text-sm">Nothing scheduled right now.</div>}
      <ul className="flex flex-col gap-2">
        {items?.map((i) => (
          <li key={i.listingId} className="card p-3">
          <div className="flex gap-3 items-center">
            {i.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element -- eBay thumbnail
              <img src={i.thumbnail} alt="" loading="lazy" decoding="async" className="w-14 h-14 rounded-lg object-cover shrink-0" />
            ) : <div className="w-14 h-14 rounded-lg shrink-0" style={{ background: "var(--glass)" }} />}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold truncate">{i.title}</p>
              <p className="text-xs flex items-center gap-1" style={{ color: "var(--text-secondary)" }}>
                <CalendarClock className="w-3.5 h-3.5" />
                {i.startTime ? `Goes live ${formatScheduled(i.startTime)}` : "Scheduled"}
                {i.price != null ? ` · ${formatMoney(i.price)}` : ""}
              </p>
            </div>
            {/* A scheduled listing's /itm page isn't public yet, so the eBay
                button opens eBay's edit page (works for scheduled listings). */}
            {ebayReviseUrl(i.listingId) ? (
              <a href={ebayReviseUrl(i.listingId)!} target="_blank" rel="noreferrer" className="btn text-xs" aria-label="Edit on eBay" title={ebayNote ?? "Edit on eBay"}><Pencil className="w-3.5 h-3.5" /></a>
            ) : ebayItemUrl(i.listingId) ? (
              <a href={ebayItemUrl(i.listingId)!} target="_blank" rel="noreferrer" className="btn text-xs" aria-label="View on eBay"><ExternalLink className="w-3.5 h-3.5" /></a>
            ) : null}
            <Link href={i.draftId ? `/drafts/${i.draftId}` : `/store/edit/${i.listingId}`} className="btn text-xs">Finish <ChevronRight className="w-3.5 h-3.5" /></Link>
          </div>
          {editing === i.listingId ? (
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
          ) : (
            <div className="mt-2 flex flex-wrap gap-x-4 text-sm">
              <button type="button" className="underline min-h-[44px]" style={{ color: "var(--accent)" }} disabled={busy === i.listingId} onClick={() => void listNow(i)}>
                List now
              </button>
              <button type="button" className="underline min-h-[44px]" style={{ color: "var(--accent)" }} disabled={busy === i.listingId}
                onClick={() => { setEditing(i.listingId); setNewTime(i.startTime ? toLocalInputValue(new Date(i.startTime)) : ""); }}>
                Change time
              </button>
              <button type="button" className="underline min-h-[44px]" style={{ color: "var(--danger)" }} disabled={busy === i.listingId} onClick={() => void cancel(i)}>
                {busy === i.listingId ? "Working…" : i.draftId ? "Cancel (back to Drafts)" : "Cancel"}
              </button>
            </div>
          )}
          {rowError[i.listingId] && <p className="text-xs mt-1" role="alert" style={{ color: "var(--danger)" }}>{rowError[i.listingId]}</p>}
          </li>
        ))}
      </ul>
    </main>
  );
}
