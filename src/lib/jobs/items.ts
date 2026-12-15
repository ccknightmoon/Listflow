// /batches page helpers (browser-safe, pure).
import type { JobRow } from "./client";

/** One row per item: its analyze job plus (if any) its publish job. */
export function itemsFromJobs(jobs: JobRow[]) {
  // Auto-list jobs (speed plan) are keyed "auto-<draftId>"; a normal publish job wins.
  const publishByDraft = new Map<string, JobRow>();
  for (const j of jobs.filter((x) => x.kind === "publish")) {
    const key = j.item_key.startsWith("auto-") ? j.item_key.slice(5) : j.item_key;
    if (!publishByDraft.has(key) || !j.item_key.startsWith("auto-")) publishByDraft.set(key, j);
  }
  return jobs
    .filter((j) => j.kind === "analyze" && !(j.result as { joined?: unknown } | null)?.joined)
    .map((a) => ({ analyze: a, publish: a.draft_id ? publishByDraft.get(a.draft_id) ?? null : null }));
}

export function statusOf(it: { analyze: JobRow; publish: JobRow | null }): { label: string; tone: "busy" | "ok" | "warn" | "bad" | "muted" } {
  const { analyze: a, publish: p } = it;
  if (p?.status === "done") return { label: "Listed", tone: "ok" };
  if (p?.status === "dead") return { label: "Listing failed — needs a look", tone: "bad" };
  if (p && p.status === "queued" && isAutoListJob(p)) return { label: "Lists by itself soon (Undo)", tone: "busy" };
  if (p?.status === "canceled" && isAutoListJob(p)) return a.result?.ready ? { label: "Ready (auto-list undone)", tone: "ok" } : { label: "Draft · check it", tone: "warn" };
  if (p && (p.status === "queued" || p.status === "running")) return { label: "Listing on eBay…", tone: "busy" };
  if (a.status === "queued") return { label: a.attempts > 0 ? "Retrying soon…" : "Waiting…", tone: "muted" };
  if (a.status === "running") return { label: "Analyzing…", tone: "busy" };
  if (a.status === "dead") return { label: "Needs a look", tone: "bad" };
  if (a.status === "canceled") return { label: "Canceled", tone: "muted" };
  return a.result?.ready ? { label: "Ready", tone: "ok" } : { label: "Draft · check it", tone: "warn" };
}


export function isAutoListJob(j: Pick<JobRow, "kind" | "item_key">): boolean {
  return j.kind === "publish" && j.item_key.startsWith("auto-");
}
