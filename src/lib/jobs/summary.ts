// Pure progress math for the tray and /batches (browser-safe).
import type { BatchProgress, JobKind, JobStatus } from "./types";

export interface JobRowLite {
  batch_id: string;
  kind: JobKind;
  status: JobStatus;
  created_at: string;
  updated_at?: string;
  draft_id?: string | null;
}

const emptyKind = () => ({ total: 0, done: 0, dead: 0, active: 0 });

export function summarizeBatches(rows: JobRowLite[]): BatchProgress[] {
  const map = new Map<string, BatchProgress>();
  for (const r of rows) {
    let b = map.get(r.batch_id);
    if (!b) {
      b = { batchId: r.batch_id, createdAt: r.created_at, total: 0, byKind: { group: emptyKind(), analyze: emptyKind(), publish: emptyKind(), price: emptyKind() } };
      map.set(r.batch_id, b);
    }
    if (r.created_at < b.createdAt) b.createdAt = r.created_at;
    const touched = r.updated_at ?? r.created_at;
    if (!b.lastAt || touched > b.lastAt) b.lastAt = touched;
    b.total++;
    const k = b.byKind[r.kind];
    k.total++;
    if (r.status === "done") k.done++;
    else if (r.status === "dead") k.dead++;
    else if (r.status === "queued" || r.status === "running") k.active++;
  }
  return [...map.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function isBatchActive(b: BatchProgress): boolean {
  return b.byKind.group.active + b.byKind.analyze.active + b.byKind.publish.active + (b.byKind.price?.active ?? 0) > 0;
}

/** One line for the tray, e.g. "Analyzing 23/50…". */
export function progressLine(b: BatchProgress): string {
  const g = b.byKind.group;
  const a = b.byKind.analyze;
  const p = b.byKind.publish;
  const pr = b.byKind.price ?? emptyKind();
  if (pr.total > 0 && pr.total === b.total) {
    if (pr.active > 0) return `Changing prices ${pr.done + pr.dead}/${pr.total}…`;
    return `${pr.done} price${pr.done === 1 ? "" : "s"} changed${pr.dead ? ` · ${pr.dead} need${pr.dead === 1 ? "s" : ""} a look` : ""}`;
  }
  if (g.active > 0) return "Grouping photos into items…";
  if (a.active > 0) return `Analyzing ${a.done + a.dead}/${a.total}…`;
  if (p.active > 0) return `Listing on eBay ${p.done + p.dead}/${p.total}…`;
  const parts = [`${a.done} draft${a.done === 1 ? "" : "s"} ready`];
  if (p.done) parts.push(`${p.done} listed`);
  const dead = a.dead + p.dead + g.dead;
  if (dead) parts.push(`${dead} need${dead === 1 ? "s" : ""} a look`);
  return parts.join(" · ");
}

/** What a batch's drafts look like now: "open" = still to list, "done" = listed / scheduled / gone / in a lot. */
export type DraftState = "open" | "done";

/**
 * Marks each batch as needing work or completed (the Batches list keeps
 * finished ones in a separate Completed area so the main list stays short).
 * Needs work = anything still running, anything stopped with a problem that
 * wasn't fixed later, or a draft from it that isn't listed or scheduled yet.
 * A draft whose state is unknown counts as open (never hide work by mistake).
 */
export function markNeedsWork(batches: BatchProgress[], rows: JobRowLite[], drafts: Map<string, DraftState>): BatchProgress[] {
  const toList = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.kind !== "analyze" || r.status !== "done" || !r.draft_id) continue;
    if (drafts.get(r.draft_id) === "done") continue;
    let set = toList.get(r.batch_id);
    if (!set) toList.set(r.batch_id, (set = new Set()));
    set.add(r.draft_id);
  }
  return batches.map((b) => {
    const open = toList.get(b.batchId)?.size ?? 0;
    // A grouping or analysis that stopped: photos that never became a draft.
    const stopped = b.byKind.group.dead + b.byKind.analyze.dead > 0;
    const needsWork = isBatchActive(b) || open > 0 || stopped;
    return { ...b, needsWork, toList: open };
  });
}
