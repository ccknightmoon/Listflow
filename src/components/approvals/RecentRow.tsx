"use client";

// One row of "What Listflow did (last 7 days)" with Undo for price drops
// (advisor layout, Dec 11, 2026): Undo opens a short panel right under the
// row with every item ticked; "Put prices back" sends them. Kinds that can't
// be undone show a grey note instead.
import { useState } from "react";
import { Loader2, Undo2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { APPROVAL_LABELS, type ProposalKind } from "@/lib/approvals";

export interface RecentRowData {
  id: string;
  kind: ProposalKind;
  status: string;
  summary: { headline?: string } | null;
  created_at: string;
  undo?: { count: number; daysLeft: number; items: Array<{ id: string; title: string; from: number; to: number | null }> } | null;
  undone?: number;
  undoneAt?: string | null;
  undoNote?: string | null;
}

const money = (n: number) => `$${n.toFixed(2)}`;
function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

export default function RecentRow({ r, onDone, openNow = false }: { r: RecentRowData; onDone: (message: string) => void; openNow?: boolean }) {
  const [open, setOpen] = useState(openNow);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(r.undo?.items.map((i) => i.id) ?? []));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const n = picked.size;
  const all = r.undo && n === r.undo.items.length;

  async function run() {
    if (!r.undo || !n) return;
    setBusy(true); setErr(null);
    try {
      const res = await apiFetch<{ message: string }>(`/api/automation/proposals/${r.id}/undo`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(all ? {} : { itemIds: [...picked] }),
      });
      setOpen(false);
      onDone(res.message);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="py-2" data-testid={`recent-${r.kind}`}>
      <div className="flex items-start gap-2">
        <p className="flex-1">
          {when(r.created_at)}: {r.summary?.headline ?? APPROVAL_LABELS[r.kind]?.title}{r.status === "auto_done" ? " (on its own)" : " (you approved)"}
          {r.undone ? <span style={{ color: "var(--text-tertiary)" }}> · {r.undone} put back{r.undoneAt ? ` ${when(r.undoneAt)}` : ""}</span> : null}
        </p>
        {r.undo && !open && (
          <button type="button" className="underline shrink-0 min-h-[32px] flex items-center gap-1" data-testid="undo-open" onClick={() => setOpen(true)}>
            <Undo2 className="w-3.5 h-3.5" /> Undo <span style={{ color: "var(--text-tertiary)" }}>({r.undo.daysLeft} day{r.undo.daysLeft === 1 ? "" : "s"} left)</span>
          </button>
        )}
      </div>
      {!r.undo && r.undoNote && <p className="mt-0.5" style={{ color: "var(--text-tertiary)" }}>{r.undoNote}</p>}
      {r.undo && open && (
        <div className="mt-2 rounded-[12px] p-3" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} data-testid="undo-panel">
          <p className="text-sm font-semibold">Put back {n} price{n === 1 ? "" : "s"}?</p>
          <p className="mt-1" style={{ color: "var(--text-secondary)" }}>
            Each goes back to its price from before {when(r.created_at)}. Items that sold, ended or you re-priced since are left alone.
            People watching already got eBay&apos;s price-drop notice; that can&apos;t be taken back.
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer">Choose items ({n} of {r.undo.items.length})</summary>
            <ul className="mt-1 flex flex-col gap-1 max-h-60 overflow-auto">
              {r.undo.items.map((i) => (
                <li key={i.id} className="flex items-center gap-2">
                  <input type="checkbox" className="w-5 h-5" aria-label={`Put back ${i.title}`} checked={picked.has(i.id)} onChange={() => setPicked((s) => { const x = new Set(s); if (x.has(i.id)) x.delete(i.id); else x.add(i.id); return x; })} />
                  <span className="flex-1 truncate">{i.title}</span>
                  <span className="shrink-0">{i.to != null ? `${money(i.to)} → ${money(i.from)}` : money(i.from)}</span>
                </li>
              ))}
            </ul>
          </details>
          {err && <p className="mt-2" style={{ color: "var(--danger)" }}>{err}</p>}
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" className="btn btn-primary text-sm min-h-[44px] px-4" disabled={busy || !n} onClick={() => void run()} data-testid="undo-confirm">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />} Put prices back
            </button>
            <button type="button" className="btn text-sm min-h-[44px] px-4" disabled={busy} onClick={() => setOpen(false)}>Keep new prices</button>
          </div>
        </div>
      )}
    </li>
  );
}
