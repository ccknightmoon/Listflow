"use client";

// "List all ready" (release/v3): one tap → every ready draft is checked with
// eBay (nothing listed by the check) and the ones eBay accepts are listed
// through the publish queue (tray shows progress; failed listings retry there).
import { useRef, useState } from "react";
import { Rocket, RotateCw, CheckCircle2, XCircle, Loader2, MinusCircle } from "lucide-react";
import Sheet from "@/components/Sheet";
import { getPublishQueue } from "@/lib/publish-queue";
import { publishInBackground, sentToServer } from "@/lib/publish-durable";
import { initialRows, runListAllReady, summarizeRows, type ReadyDraft, type ReadyRow } from "@/lib/list-all-ready";

async function fetchAllReady(): Promise<ReadyDraft[]> {
  const out: ReadyDraft[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await fetch(`/api/drafts?filter=ready&pageSize=100&page=${page}&sort=oldest`);
    if (!r.ok) throw new Error("Couldn't load your drafts.");
    const j = (await r.json()) as { drafts?: ReadyDraft[]; totalPages?: number };
    out.push(...(j.drafts ?? []));
    if (page >= (j.totalPages ?? 1)) break;
  }
  return out;
}

async function checkWithEbay(draftId: string) {
  const res = await fetch("/api/ebay/list", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draftId, verifyOnly: true }) });
  const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; connect?: boolean; reconnect?: boolean };
  if (!res.ok && !data.error && !data.connect && !data.reconnect) data.error = `eBay check failed (HTTP ${res.status}).`;
  return data;
}

const inQueue = (id: string) => sentToServer(id) || getPublishQueue().getItems().some((i) => i.draftId === id && i.status !== "failed");

export function ReadyRowsView({ rows, onRetry }: { rows: ReadyRow[]; onRetry?: (id: string) => void }) {
  const icon = (r: ReadyRow) =>
    r.status === "queued" ? <CheckCircle2 className="w-4 h-4" style={{ color: "var(--success)" }} />
    : r.status === "rejected" ? <XCircle className="w-4 h-4" style={{ color: "var(--danger)" }} />
    : r.status === "checking" ? <Loader2 className="w-4 h-4 animate-spin" />
    : <MinusCircle className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />;
  return (
    <ul className="flex flex-col gap-1" data-testid="ready-rows">
      {rows.map((r) => (
        <li key={r.id} className="flex items-start gap-2 text-sm py-1">
          <span className="mt-0.5">{icon(r)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate">{r.title}</p>
            {r.message && <p className="text-xs" style={{ color: r.status === "rejected" ? "var(--danger)" : "var(--text-secondary)" }}>{r.message}</p>}
          </div>
          {r.status === "rejected" && onRetry && (
            <button type="button" className="btn text-xs px-2 py-1" onClick={() => onRetry(r.id)}><RotateCw className="w-3 h-3 inline" /> Check again</button>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function ListAllReady() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ReadyRow[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  async function run(target: ReadyRow[]) {
    setRunning(true);
    cancelled.current = false;
    try {
      await runListAllReady(target, {
        check: checkWithEbay,
        enqueue: (d) => void publishInBackground(d),
        inQueue,
        onUpdate: (r) => setRows((all) => all.map((x) => r.find((y) => y.id === x.id) ?? x)),
        cancelled: () => cancelled.current,
      });
    } finally {
      setRunning(false);
    }
  }

  async function start() {
    setOpen(true);
    setError(null);
    setRows([]);
    try {
      const drafts = await fetchAllReady();
      const r = initialRows(drafts, inQueue);
      setRows(r);
      if (r.some((x) => x.status === "waiting")) await run(r);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const sum = summarizeRows(rows);
  return (
    <>
      <button type="button" className="btn text-sm inline-flex items-center gap-1.5" onClick={start} disabled={running}>
        <Rocket className="w-4 h-4" /> List all ready
      </button>
      <Sheet open={open} onClose={() => { cancelled.current = true; setOpen(false); }} title="List all ready">
        <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
          Each ready draft is checked with eBay first (nothing is listed by the check). The ones eBay accepts are listed one after another; progress also shows in the tray. Closing this stops the checks; anything already accepted keeps listing.
        </p>
        {error && <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
        {!error && rows.length === 0 && <p className="text-sm">{running ? "Loading…" : "No ready drafts right now."}</p>}
        {rows.length > 0 && (
          <p className="text-sm font-medium mb-2">
            {sum.queued} listing · {sum.rejected} need a fix · {sum.waiting + sum.checking} to check{sum.skipped ? ` · ${sum.skipped} skipped` : ""}
          </p>
        )}
        <ReadyRowsView rows={rows} onRetry={running ? undefined : (id) => {
          const row = rows.find((r) => r.id === id);
          if (row) void run([{ ...row, status: "waiting", message: undefined }]);
        }} />
      </Sheet>
    </>
  );
}
